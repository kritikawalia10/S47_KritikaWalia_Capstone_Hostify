const express = require('express');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const cors = require('cors');
const axios = require('axios');
const dns = require('node:dns');
require('dotenv').config();

const mongoDnsServers = (process.env.MONGODB_DNS_SERVERS || '')
  .split(',')
  .map(server => server.trim())
  .filter(Boolean);

if (mongoDnsServers.length > 0) {
  dns.setServers(mongoDnsServers);
}

const app = express();
const PORT = process.env.PORT || 8080;
const allowedOrigins = (process.env.CORS_ORIGINS || 'http://localhost:5173')
  .split(',')
  .map(origin => origin.trim())
  .filter(Boolean);

if (process.env.TRUST_PROXY === '1') app.set('trust proxy', 1);

app.use(express.json({ limit: '16kb' }));
app.use(cors({
  origin(origin, callback) {
    callback(null, !origin || allowedOrigins.includes(origin));
  }
}));

// ─── Local Fallback State ────────────────────────────────────────────────────
let storageMode = 'uninitialized';
let storageReady = false;
let usersDb = [];
let hostelsDb = [];
let bookingsDb = [];

const generateId = () => new mongoose.Types.ObjectId().toString();

// ─── Models ──────────────────────────────────────────────────────────────────
const User = require('./models/User');
const Hostel = require('./models/Hostel');
const Booking = require('./models/Booking');

// ─── Seed MongoDB ─────────────────────────────────────────────────────────────
const seedData = async () => {
  const count = await Hostel.countDocuments();
  if (count > 0) return;

  console.log('📦 Seeding initial data to MongoDB...');
  const salt = await bcrypt.genSalt(10);
  const hashedPassword = await bcrypt.hash('password123', salt);

  let owner = await User.findOne({ email: 'owner@hostify.com' });
  if (!owner) {
    owner = await new User({ name: 'Kritika (Host)', email: 'owner@hostify.com', password: hashedPassword, role: 'owner' }).save();
  }

  await Hostel.insertMany([
    { hostelName: 'Green Heights Girls PG', roomsAvail: 10, roomType: 'Single AC & Non-AC', price: 12000, imgUrl: 'https://images.unsplash.com/photo-1555854877-bab0e564b8d5?auto=format&fit=crop&q=80&w=600', ownerId: owner._id },
    { hostelName: 'Blue Horizon Boys PG',  roomsAvail: 14, roomType: 'Double AC',          price: 15000, imgUrl: 'https://images.unsplash.com/photo-1596276122653-651a3898309f?auto=format&fit=crop&q=80&w=600', ownerId: owner._id },
    { hostelName: 'Silver Pine PG',         roomsAvail: 17, roomType: 'Single Non-AC',      price: 10000, imgUrl: 'https://images.unsplash.com/photo-1626806787461-102c1bfaaea1?auto=format&fit=crop&q=80&w=600', ownerId: owner._id },
    { hostelName: 'Apex Elite Residence',   roomsAvail: 21, roomType: 'Suite AC',           price: 18000, imgUrl: 'https://images.unsplash.com/photo-1522708323590-d24dbb6b0267?auto=format&fit=crop&q=80&w=600', ownerId: owner._id },
  ]);
  console.log('✅ Seeding complete');
};

// ─── Seed Local Fallback ─────────────────────────────────────────────────────
const seedLocalFallbackData = async () => {
  const salt = await bcrypt.genSalt(10);

  const ownerPassword = await bcrypt.hash('password123', salt);
  const guestPassword = await bcrypt.hash('password123', salt);

  usersDb = [
    { _id: '000000000000000000000001', name: 'Kritika (Host)', email: 'owner@hostify.com', password: ownerPassword, role: 'owner' },
    { _id: '000000000000000000000002', name: 'Guest Tester',   email: 'user@hostify.com',  password: guestPassword, role: 'user'  },
  ];

  hostelsDb = [
    { _id: '100000000000000000000001', hostelName: 'Green Heights Girls PG', roomsAvail: 10, roomType: 'Single AC & Non-AC', price: 12000, imgUrl: 'https://images.unsplash.com/photo-1555854877-bab0e564b8d5?auto=format&fit=crop&q=80&w=600', ownerId: '000000000000000000000001' },
    { _id: '100000000000000000000002', hostelName: 'Blue Horizon Boys PG',   roomsAvail: 14, roomType: 'Double AC',           price: 15000, imgUrl: 'https://images.unsplash.com/photo-1596276122653-651a3898309f?auto=format&fit=crop&q=80&w=600', ownerId: '000000000000000000000001' },
    { _id: '100000000000000000000003', hostelName: 'Silver Pine PG',          roomsAvail: 17, roomType: 'Single Non-AC',       price: 10000, imgUrl: 'https://images.unsplash.com/photo-1626806787461-102c1bfaaea1?auto=format&fit=crop&q=80&w=600', ownerId: '000000000000000000000001' },
    { _id: '100000000000000000000004', hostelName: 'Apex Elite Residence',    roomsAvail: 21, roomType: 'Suite AC',            price: 18000, imgUrl: 'https://images.unsplash.com/photo-1522708323590-d24dbb6b0267?auto=format&fit=crop&q=80&w=600', ownerId: '000000000000000000000001' },
  ];

  console.log('✅ Local in-memory demo data initialized');
};

const initializeStorage = async () => {
  if (!process.env.JWT_SECRET) {
    throw new Error('JWT_SECRET is required');
  }

  let connectionError;

  if (!process.env.URL) {
    connectionError = new Error('MongoDB URL is not configured');
  } else {
    try {
      await mongoose.connect(process.env.URL);
    } catch (error) {
      connectionError = error;
    }
  }

  if (connectionError) {
    if (process.env.DATABASE_FALLBACK !== 'memory') {
      throw new Error('MongoDB connection failed and the in-memory fallback is disabled');
    }

    console.warn('MongoDB unavailable; DATABASE_FALLBACK=memory enables process-local demo data.');
    await seedLocalFallbackData();
    storageMode = 'memory';
    storageReady = true;
    return;
  }

  console.log('✅ MongoDB connected successfully');
  await seedData();
  storageMode = 'mongo';
  storageReady = true;
};

app.use((req, res, next) => {
  if (!storageReady) return res.status(503).json({ message: 'Service is initializing' });
  next();
});

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isValidObjectId = value => typeof value === 'string'
  && /^[a-f\d]{24}$/i.test(value)
  && mongoose.Types.ObjectId.isValid(value);

const getBody = (body, allowedFields) => {
  if (!isPlainObject(body)) throw new HttpError(400, 'Request body must be a JSON object');
  const unexpected = Object.keys(body).find(field => !allowedFields.includes(field));
  if (unexpected) throw new HttpError(400, `Unexpected field: ${unexpected}`);
  return body;
};

const validateCredentials = (body, registration = false) => {
  const fields = registration ? ['name', 'email', 'password', 'role'] : ['email', 'password'];
  const data = getBody(body, fields);
  const email = typeof data.email === 'string' ? data.email.trim().toLowerCase() : '';
  const password = data.password;

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    throw new HttpError(400, 'A valid email address is required');
  }
  if (typeof password !== 'string' || !password.trim() || password.length > 128) {
    throw new HttpError(400, 'Password must be a non-empty string of at most 128 characters');
  }

  const result = { email, password };
  if (registration) {
    if (data.name !== undefined && (typeof data.name !== 'string' || data.name.trim().length > 100)) {
      throw new HttpError(400, 'Name must be a string of at most 100 characters');
    }
    if (data.role !== undefined && !['user', 'owner'].includes(data.role)) {
      throw new HttpError(400, 'Role must be user or owner');
    }
    result.name = typeof data.name === 'string' ? data.name.trim() : '';
    result.role = data.role || 'user';
  }
  return result;
};

const validateHostel = (body, partial = false) => {
  const fields = ['hostelName', 'roomsAvail', 'roomType', 'price', 'imgUrl'];
  const data = getBody(body, fields);
  const result = {};

  if (partial && Object.keys(data).length === 0) {
    throw new HttpError(400, 'At least one listing field is required');
  }

  for (const field of ['hostelName', 'roomType']) {
    if (!partial && data[field] === undefined) throw new HttpError(400, `${field} is required`);
    if (data[field] !== undefined) {
      if (typeof data[field] !== 'string' || !data[field].trim() || data[field].trim().length > 120) {
        throw new HttpError(400, `${field} must be a non-empty string of at most 120 characters`);
      }
      result[field] = data[field].trim();
    }
  }

  if (!partial && data.roomsAvail === undefined) throw new HttpError(400, 'roomsAvail is required');
  if (data.roomsAvail !== undefined) {
    const minRooms = partial ? 0 : 1;
    if (!Number.isSafeInteger(data.roomsAvail) || data.roomsAvail < minRooms) {
      throw new HttpError(400, `roomsAvail must be an integer of at least ${minRooms}`);
    }
    result.roomsAvail = data.roomsAvail;
  }

  if (!partial && data.price === undefined) throw new HttpError(400, 'price is required');
  if (data.price !== undefined) {
    if (typeof data.price !== 'number' || !Number.isFinite(data.price) || data.price < 0) {
      throw new HttpError(400, 'price must be a non-negative number');
    }
    result.price = data.price;
  }

  if (data.imgUrl !== undefined) {
    if (typeof data.imgUrl !== 'string' || !data.imgUrl.trim()) {
      throw new HttpError(400, 'imgUrl must be a valid HTTP or HTTPS URL');
    }
    let imageUrl;
    try {
      imageUrl = new URL(data.imgUrl.trim());
    } catch {
      throw new HttpError(400, 'imgUrl must be a valid HTTP or HTTPS URL');
    }
    if (!['http:', 'https:'].includes(imageUrl.protocol)) {
      throw new HttpError(400, 'imgUrl must be a valid HTTP or HTTPS URL');
    }
    result.imgUrl = imageUrl.toString();
  }

  return result;
};

const sendError = (res, error, operation) => {
  if (error instanceof HttpError) {
    return res.status(error.status).json({ message: error.message });
  }
  if (error.name === 'ValidationError' || error.name === 'CastError') {
    return res.status(400).json({ message: 'Request data is invalid' });
  }
  if (error.code === 11000) {
    return res.status(409).json({ message: 'A user with this email already exists' });
  }
  console.error(`${operation} failed:`, error.message);
  return res.status(500).json({ message: 'Server error' });
};

// ─── Auth Middleware ──────────────────────────────────────────────────────────
const auth = (req, res, next) => {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) return res.status(401).json({ message: 'No token provided' });
  try {
    req.user = jwt.verify(header.split(' ')[1], process.env.JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ message: 'Invalid token' });
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// AUTH ROUTES
// ─────────────────────────────────────────────────────────────────────────────

app.post('/api/auth/register', async (req, res) => {
  try {
    const { name, email, password, role } = validateCredentials(req.body, true);
    if (storageMode === 'memory') {
      if (usersDb.find(u => u.email === email)) {
        return res.status(409).json({ message: 'A user with this email already exists' });
      }

      const hashedPassword = await bcrypt.hash(password, 10);
      usersDb.push({ _id: generateId(), name, email, password: hashedPassword, role });
      return res.status(201).json({ message: 'Registered successfully' });
    }

    if (await User.findOne({ email })) {
      return res.status(409).json({ message: 'A user with this email already exists' });
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    await new User({ name, email, password: hashedPassword, role }).save();
    res.status(201).json({ message: 'User registered successfully' });
  } catch (error) {
    sendError(res, error, 'Registration');
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = validateCredentials(req.body);
    const user = storageMode === 'memory'
      ? usersDb.find(u => u.email === email)
      : await User.findOne({ email });

    if (!user) return res.status(404).json({ message: 'User not found' });

    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) return res.status(401).json({ message: 'Invalid credentials' });

    const token = jwt.sign(
      { userId: user._id, role: user.role, name: user.name },
      process.env.JWT_SECRET,
      { expiresIn: '7d' }
    );
    res.json({ token, role: user.role, name: user.name });
  } catch (error) {
    sendError(res, error, 'Login');
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// HOSTEL ROUTES
// ─────────────────────────────────────────────────────────────────────────────

// GET all hostels (public)
app.get('/api/hostels', async (req, res) => {
  try {
    if (storageMode === 'memory') {
      return res.json(hostelsDb.map(h => ({
        ...h,
        ownerId: usersDb.find(u => u._id === h.ownerId) || { name: 'Unknown', email: '' }
      })));
    }
    res.json(await Hostel.find({}).populate('ownerId', 'name email'));
  } catch (err) {
    res.status(500).json({ message: 'Server error' });
  }
});

// GET owner's own listings (host only)
app.get('/api/hostels/my-listings', auth, async (req, res) => {
  if (req.user.role !== 'owner') return res.status(403).json({ message: 'Hosts only' });
  try {
    if (storageMode === 'memory') return res.json(hostelsDb.filter(h => h.ownerId === req.user.userId));
    res.json(await Hostel.find({ ownerId: req.user.userId }));
  } catch (error) {
    sendError(res, error, 'Get host listings');
  }
});

// GET single hostel by id
app.get('/api/hostels/:id', async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) throw new HttpError(400, 'Invalid hostel id');
    if (storageMode === 'memory') {
      const h = hostelsDb.find(h => h._id === req.params.id);
      return h ? res.json(h) : res.status(404).json({ message: 'Not found' });
    }
    const h = await Hostel.findById(req.params.id);
    h ? res.json(h) : res.status(404).json({ message: 'Not found' });
  } catch (error) {
    sendError(res, error, 'Get hostel');
  }
});

// POST create hostel (host only)
app.post('/api/hostels', auth, async (req, res) => {
  if (req.user.role !== 'owner') return res.status(403).json({ message: 'Hosts only' });
  try {
    const data = validateHostel(req.body);
    const defaultImg = 'https://images.unsplash.com/photo-1555854877-bab0e564b8d5?auto=format&fit=crop&q=80&w=600';
    if (storageMode === 'memory') {
      const h = { _id: generateId(), ...data, imgUrl: data.imgUrl || defaultImg, ownerId: req.user.userId };
      hostelsDb.push(h);
      return res.status(201).json({ message: 'Hostel created', hostel: h });
    }
    const h = await new Hostel({ ...data, imgUrl: data.imgUrl || defaultImg, ownerId: req.user.userId }).save();
    res.status(201).json({ message: 'Hostel created', hostel: h });
  } catch (error) {
    sendError(res, error, 'Create hostel');
  }
});

// PUT update hostel (host only, must own it)
app.put('/api/hostels/:id', auth, async (req, res) => {
  if (req.user.role !== 'owner') return res.status(403).json({ message: 'Hosts only' });
  try {
    if (!isValidObjectId(req.params.id)) throw new HttpError(400, 'Invalid hostel id');
    const data = validateHostel(req.body, true);
    if (storageMode === 'memory') {
      const h = hostelsDb.find(h => h._id === req.params.id);
      if (!h) return res.status(404).json({ message: 'Not found' });
      if (h.ownerId !== req.user.userId) return res.status(403).json({ message: 'Unauthorized' });
      Object.assign(h, data);
      return res.json({ message: 'Hostel updated', hostel: h });
    }
    const h = await Hostel.findById(req.params.id);
    if (!h) return res.status(404).json({ message: 'Not found' });
    if (h.ownerId.toString() !== req.user.userId) return res.status(403).json({ message: 'Unauthorized' });
    Object.assign(h, data);
    await h.save();
    res.json({ message: 'Hostel updated', hostel: h });
  } catch (error) {
    sendError(res, error, 'Update hostel');
  }
});

// DELETE hostel (host only, must own it)
app.delete('/api/hostels/:id', auth, async (req, res) => {
  if (req.user.role !== 'owner') return res.status(403).json({ message: 'Hosts only' });
  try {
    if (!isValidObjectId(req.params.id)) throw new HttpError(400, 'Invalid hostel id');
    if (storageMode === 'memory') {
      const idx = hostelsDb.findIndex(h => h._id === req.params.id);
      if (idx === -1) return res.status(404).json({ message: 'Not found' });
      if (hostelsDb[idx].ownerId !== req.user.userId) return res.status(403).json({ message: 'Unauthorized' });
      hostelsDb.splice(idx, 1);
      bookingsDb = bookingsDb.filter(b => b.hostelId !== req.params.id);
      return res.json({ message: 'Hostel deleted' });
    }
    const h = await Hostel.findById(req.params.id);
    if (!h) return res.status(404).json({ message: 'Not found' });
    if (h.ownerId.toString() !== req.user.userId) return res.status(403).json({ message: 'Unauthorized' });
    await Hostel.findByIdAndDelete(req.params.id);
    res.json({ message: 'Hostel deleted' });
  } catch (error) {
    sendError(res, error, 'Delete hostel');
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// BOOKING ROUTES
// ─────────────────────────────────────────────────────────────────────────────

const validateBookingRequest = (body, hostel) => {
  const data = getBody(body, [
    'hostelId',
    'phone',
    'moveInDate',
    'durationMonths',
    'occupants',
    'message',
    'requestAcknowledged'
  ]);
  if (!isValidObjectId(data.hostelId)) throw new HttpError(400, 'A valid hostelId is required');

  const phone = typeof data.phone === 'string'
    ? data.phone.trim().replace(/[\s()-]/g, '')
    : '';
  if (!/^\+?[1-9]\d{7,14}$/.test(phone)) {
    throw new HttpError(400, 'A valid contact phone number is required');
  }

  if (typeof data.moveInDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(data.moveInDate)) {
    throw new HttpError(400, 'A valid move-in date is required');
  }
  const moveInDate = new Date(`${data.moveInDate}T00:00:00.000Z`);
  if (Number.isNaN(moveInDate.getTime()) || moveInDate.toISOString().slice(0, 10) !== data.moveInDate) {
    throw new HttpError(400, 'A valid move-in date is required');
  }
  if (data.moveInDate < new Date().toISOString().slice(0, 10)) {
    throw new HttpError(400, 'Move-in date cannot be in the past');
  }

  if (!Number.isSafeInteger(data.durationMonths) || data.durationMonths < 1 || data.durationMonths > 24) {
    throw new HttpError(400, 'Stay duration must be between 1 and 24 months');
  }
  if (!Number.isSafeInteger(data.occupants) || data.occupants < 1 || data.occupants > 10) {
    throw new HttpError(400, 'Occupants must be a whole number between 1 and 10');
  }

  const roomType = hostel.roomType || '';
  const singleRoom = /\bSingle\b/i.test(roomType);
  const doubleRoom = !singleRoom && /\bDouble\b/i.test(roomType);
  if (singleRoom && data.occupants > 1) {
    throw new HttpError(400, 'Single rooms allow one occupant');
  }
  if (doubleRoom && data.occupants > 2) {
    throw new HttpError(400, 'Double rooms allow up to two occupants');
  }

  if (data.message !== undefined && (typeof data.message !== 'string' || data.message.trim().length > 500)) {
    throw new HttpError(400, 'Message must be a string of at most 500 characters');
  }
  if (data.requestAcknowledged !== true) {
    throw new HttpError(400, 'Please acknowledge that this is a request pending host approval');
  }

  return {
    guestPhone: phone,
    moveInDate,
    durationMonths: data.durationMonths,
    occupants: data.occupants,
    message: data.message ? data.message.trim() : '',
    requestAcknowledgedAt: new Date()
  };
};

// POST book a hostel (guest only)
app.post('/api/bookings', auth, async (req, res) => {
  if (req.user.role !== 'user') return res.status(403).json({ message: 'Guests only' });
  try {
    if (!isPlainObject(req.body)) throw new HttpError(400, 'Request body must be a JSON object');
    if (!isValidObjectId(req.body.hostelId)) throw new HttpError(400, 'A valid hostelId is required');
    const { hostelId } = req.body;
    if (storageMode === 'memory') {
      const h = hostelsDb.find(h => h._id === hostelId);
      if (!h) return res.status(404).json({ message: 'Hostel not found' });
      if (h.roomsAvail <= 0) return res.status(400).json({ message: 'No rooms available' });
      const requestDetails = validateBookingRequest(req.body, h);
      const b = {
        _id: generateId(),
        hostelId,
        userId: req.user.userId,
        ...requestDetails,
        status: 'Pending',
        createdAt: new Date().toISOString()
      };
      bookingsDb.push(b);
      return res.status(201).json({ message: 'Booking requested successfully', booking: b });
    }
    const h = await Hostel.findById(hostelId);
    if (!h) return res.status(404).json({ message: 'Hostel not found' });
    if (h.roomsAvail <= 0) return res.status(400).json({ message: 'No rooms available' });
    const requestDetails = validateBookingRequest(req.body, h);
    const b = await new Booking({ hostelId, userId: req.user.userId, ...requestDetails }).save();
    res.status(201).json({ message: 'Booking requested successfully', booking: b });
  } catch (error) {
    sendError(res, error, 'Create booking');
  }
});

// GET guest's own bookings
app.get('/api/bookings/my-bookings', auth, async (req, res) => {
  if (req.user.role !== 'user') return res.status(403).json({ message: 'Guests only' });
  try {
    if (storageMode === 'memory') {
      return res.json(bookingsDb.filter(b => b.userId === req.user.userId).map(b => ({ ...b, hostelId: hostelsDb.find(h => h._id === b.hostelId) })));
    }
    res.json(await Booking.find({ userId: req.user.userId }).populate('hostelId'));
  } catch (error) {
    sendError(res, error, 'Get guest bookings');
  }
});

// GET all bookings on host's own properties
app.get('/api/bookings/owner-bookings', auth, async (req, res) => {
  if (req.user.role !== 'owner') return res.status(403).json({ message: 'Hosts only' });
  try {
    if (storageMode === 'memory') {
      const myIds = hostelsDb.filter(h => h.ownerId === req.user.userId).map(h => h._id);
      return res.json(bookingsDb.filter(b => myIds.includes(b.hostelId)).map(b => {
        const guest = usersDb.find(u => u._id === b.userId) || {};
        return { ...b, hostelId: hostelsDb.find(h => h._id === b.hostelId), userId: { _id: guest._id, name: guest.name, email: guest.email } };
      }));
    }
    const myHostels = await Hostel.find({ ownerId: req.user.userId });
    const ids = myHostels.map(h => h._id);
    res.json(await Booking.find({ hostelId: { $in: ids } }).populate('hostelId').populate('userId', 'name email'));
  } catch (error) {
    sendError(res, error, 'Get host bookings');
  }
});

// PUT accept or reject a booking (host only)
app.put('/api/bookings/:id', auth, async (req, res) => {
  if (req.user.role !== 'owner') return res.status(403).json({ message: 'Hosts only' });
  try {
    if (!isValidObjectId(req.params.id)) throw new HttpError(400, 'Invalid booking id');
    const { status } = getBody(req.body, ['status']);
    if (!['Confirmed', 'Rejected'].includes(status)) throw new HttpError(400, 'Status must be Confirmed or Rejected');

    if (storageMode === 'memory') {
      const b = bookingsDb.find(b => b._id === req.params.id);
      if (!b) return res.status(404).json({ message: 'Booking not found' });
      const h = hostelsDb.find(h => h._id === b.hostelId);
      if (!h || h.ownerId !== req.user.userId) return res.status(403).json({ message: 'Unauthorized' });

      if (b.status !== 'Pending') throw new HttpError(409, 'Booking has already been processed');
      if (status === 'Confirmed' && h.roomsAvail <= 0) {
        throw new HttpError(409, 'No rooms are available to confirm this booking');
      }

      if (status === 'Confirmed') h.roomsAvail -= 1;
      b.status = status;
      return res.json({ message: `Booking ${status.toLowerCase()}`, booking: b });
    }

    const session = await mongoose.startSession();
    let updatedBooking;
    try {
      await session.withTransaction(async () => {
        const booking = await Booking.findById(req.params.id).session(session);
        if (!booking) throw new HttpError(404, 'Booking not found');
        if (booking.status !== 'Pending') throw new HttpError(409, 'Booking has already been processed');

        const hostel = await Hostel.findById(booking.hostelId).session(session);
        if (!hostel) throw new HttpError(404, 'Hostel not found');
        if (hostel.ownerId.toString() !== req.user.userId) throw new HttpError(403, 'Unauthorized');

        if (status === 'Confirmed') {
          const inventoryUpdate = await Hostel.findOneAndUpdate(
            { _id: booking.hostelId, ownerId: req.user.userId, roomsAvail: { $gt: 0 } },
            { $inc: { roomsAvail: -1 } },
            { new: true, session }
          );
          if (!inventoryUpdate) throw new HttpError(409, 'No rooms are available to confirm this booking');
        }

        updatedBooking = await Booking.findOneAndUpdate(
          { _id: booking._id, status: 'Pending' },
          { $set: { status } },
          { new: true, session }
        );
        if (!updatedBooking) throw new HttpError(409, 'Booking has already been processed');
      });
    } finally {
      await session.endSession();
    }
    const bookingResponse = await Booking.findById(updatedBooking._id).populate('hostelId');
    res.json({ message: `Booking ${status.toLowerCase()}`, booking: bookingResponse });
  } catch (error) {
    if (error.code === 20 || error.codeName === 'IllegalOperation') {
      return sendError(res, new HttpError(503, 'Booking updates require MongoDB transaction support'), 'Update booking');
    }
    sendError(res, error, 'Update booking');
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// AI RECOMMENDATION ROUTE
// ─────────────────────────────────────────────────────────────────────────────

const AI_MESSAGE_MAX_LENGTH = 2000;
const AI_RATE_WINDOW_MS = 15 * 60 * 1000;
const AI_RATE_LIMIT = 20;
const aiRequestCounts = new Map();
const AI_RATE_MAX_CLIENTS = 1000;

const limitAiRequests = (req, res, next) => {
  const now = Date.now();
  const key = req.ip || req.socket.remoteAddress || 'unknown';
  let entry = aiRequestCounts.get(key);

  if (!entry && aiRequestCounts.size >= AI_RATE_MAX_CLIENTS) {
    for (const [address, requestEntry] of aiRequestCounts) {
      if (now >= requestEntry.resetAt) aiRequestCounts.delete(address);
    }
    if (aiRequestCounts.size >= AI_RATE_MAX_CLIENTS) {
      res.set('Retry-After', String(Math.ceil(AI_RATE_WINDOW_MS / 1000)));
      return res.status(429).json({ message: 'AI request capacity is temporarily full. Please try again later.' });
    }
  }

  if (!entry || now >= entry.resetAt) {
    entry = { count: 0, resetAt: now + AI_RATE_WINDOW_MS };
  }
  if (entry.count >= AI_RATE_LIMIT) {
    res.set('Retry-After', String(Math.ceil((entry.resetAt - now) / 1000)));
    return res.status(429).json({ message: 'Too many AI requests. Please try again later.' });
  }

  entry.count += 1;
  aiRequestCounts.set(key, entry);
  next();
};

app.post('/api/ai/chat', limitAiRequests, async (req, res) => {
  let message;

  try {
    const body = getBody(req.body, ['message']);
    if (typeof body.message !== 'string' || !body.message.trim()) {
      throw new HttpError(400, 'Message is required');
    }
    if (body.message.length > AI_MESSAGE_MAX_LENGTH) {
      throw new HttpError(400, `Message must be at most ${AI_MESSAGE_MAX_LENGTH} characters`);
    }
    message = body.message.trim();

    const list = storageMode === 'memory' ? hostelsDb : await Hostel.find({});
    const apiKey = process.env.GEMINI_API_KEY;

    // Graceful fallback if API key not configured
    if (!apiKey || apiKey.trim() === '') {
      const featured = list.slice(0, 3);
      return res.json({
        reply: `Hi! I'm your Hostify AI Assistant 🏠\n\nHere are some featured stays from our current listings:\n\n${featured.map(h => `• **${h.hostelName}** — ₹${h.price}/month (${h.roomType}) — ${h.roomsAvail} rooms available`).join('\n')}\n\n💡 *Pro Tip: Add your Gemini API key to \`.env\` (GEMINI_API_KEY) to unlock full AI-powered recommendations!*`
      });
    }

    const context = list.map(h => `- ${h.hostelName}: ${h.roomsAvail} rooms available, ${h.roomType}, ₹${h.price}/month`).join('\n');
    const prompt = `You are "Hostify AI Assistant", a friendly and smart accommodation recommender for a hostel & PG booking platform in India.

Available listings in our database:
${context}

User query: "${message}"

Instructions:
- Recommend ONLY from the listings provided above
- If the user mentions a budget, suggest options at or below that amount
- If they mention AC/Non-AC or room type, filter accordingly
- Keep response short (2–4 sentences), warm and helpful
- Use **bold** for hostel names and show prices in ₹
- Do NOT invent hostels that aren't in the list`;

    const response = await axios.post(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${apiKey}`,
      { contents: [{ parts: [{ text: prompt }] }] }
    );

    const reply = response.data?.candidates?.[0]?.content?.parts?.[0]?.text
      || 'Sorry, I could not generate a recommendation right now. Please try again!';

    res.json({ reply });
  } catch (error) {
    if (error instanceof HttpError) return sendError(res, error, 'AI chat');
    console.error('AI chat request failed');
    res.status(503).json({ message: 'AI assistant is temporarily unavailable' });
  }
});

// ─── Root Route (Health Check) ───────────────────────────────────────────────
app.get('/', (req, res) => {
  res.json({
    message: '🏠 Hostify API is running!',
    version: '1.0.0',
    status: 'OK',
    database: storageMode === 'memory' ? 'Local In-Memory (Fallback)' : 'MongoDB Atlas',
    note: 'The React frontend runs on http://localhost:5173',
    endpoints: {
      auth: ['POST /api/auth/register', 'POST /api/auth/login'],
      hostels: ['GET /api/hostels', 'POST /api/hostels', 'PUT /api/hostels/:id', 'DELETE /api/hostels/:id'],
      bookings: ['POST /api/bookings', 'GET /api/bookings/my-bookings', 'GET /api/bookings/owner-bookings', 'PUT /api/bookings/:id'],
      ai: ['POST /api/ai/chat']
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error.type === 'entity.too.large') {
    return res.status(413).json({ message: 'Request body is too large' });
  }
  if (error instanceof SyntaxError && error.status === 400 && Object.prototype.hasOwnProperty.call(error, 'body')) {
    return res.status(400).json({ message: 'Malformed JSON request body' });
  }
  sendError(res, error, 'Request');
});

const start = async () => {
  await initializeStorage();
  const server = app.listen(PORT, () => {
    console.log(`🚀 Hostify server running on port ${server.address().port} (${storageMode})`);
  });
  return server;
};

if (require.main === module) {
  start().catch(() => {
    console.error('Hostify startup failed. Check JWT_SECRET, MongoDB configuration, and DATABASE_FALLBACK.');
    process.exitCode = 1;
  });
}
