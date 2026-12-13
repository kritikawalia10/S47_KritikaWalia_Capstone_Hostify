const mongoose = require('mongoose');

const bookingSchema = new mongoose.Schema({
  hostelId: { type: mongoose.Schema.Types.ObjectId, ref: 'Hostel', required: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  guestPhone: { type: String, required: true },
  moveInDate: { type: Date, required: true },
  durationMonths: { type: Number, required: true, min: 1, max: 24 },
  occupants: { type: Number, required: true, min: 1, max: 10 },
  message: { type: String, default: '', maxlength: 500 },
  requestAcknowledgedAt: { type: Date, required: true },
  status: { type: String, enum: ['Pending', 'Confirmed', 'Rejected'], default: 'Pending' }
}, {
  timestamps: true
});

module.exports = mongoose.model('Booking', bookingSchema);
