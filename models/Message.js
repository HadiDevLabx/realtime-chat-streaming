const mongoose = require('mongoose');

const messageSchema = new mongoose.Schema({
  username: { 
    type: String, 
    required: true 
  },
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  content: { 
    type: String, 
    required: true 
  },
  timestamp: { 
    type: Date, 
    default: Date.now 
  },
  type: { 
    type: String, 
    enum: ['text', 'file'], 
    default: 'text' 
  },
  fileName: String,
  fileSize: Number,
  filePath: String,
  edited: {
    type: Boolean,
    default: false
  },
  editedAt: Date
});

module.exports = mongoose.model('Message', messageSchema);
