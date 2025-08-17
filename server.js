const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const mongoose = require('mongoose');
const cors = require('cors');
const path = require('path');
const multer = require('multer');
const fs = require('fs');
require('dotenv').config();

const app = express();
const server = http.createServer(app);
const io = socketIo(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  }
});

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.static('public'));
app.use('/uploads', express.static('uploads'));

// Create uploads directory if it doesn't exist
if (!fs.existsSync('uploads')) {
  fs.mkdirSync('uploads');
}

// MongoDB connection
const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost:27017/chat-app';
mongoose.connect(MONGODB_URI)
  .then(() => console.log('Connected to MongoDB'))
  .catch(err => console.error('MongoDB connection error:', err));

// Message Schema
const messageSchema = new mongoose.Schema({
  username: { type: String, required: true },
  content: { type: String, required: true },
  timestamp: { type: Date, default: Date.now },
  type: { type: String, enum: ['text', 'file'], default: 'text' },
  fileName: String,
  fileSize: Number,
  filePath: String
});

const Message = mongoose.model('Message', messageSchema);

// User Schema
const userSchema = new mongoose.Schema({
  username: { type: String, required: true, unique: true },
  email: { type: String, required: true, unique: true },
  password: { type: String, required: true },
  isOnline: { type: Boolean, default: false },
  lastSeen: { type: Date, default: Date.now }
});

const User = mongoose.model('User', userSchema);

// File upload configuration
const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, 'uploads/');
  },
  filename: function (req, file, cb) {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, file.fieldname + '-' + uniqueSuffix + path.extname(file.originalname));
  }
});

const upload = multer({ 
  storage: storage,
  limits: {
    fileSize: 10 * 1024 * 1024 // 10MB limit
  }
});

// Routes
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// API Routes
app.get('/api/messages', async (req, res) => {
  try {
    const messages = await Message.find().sort({ timestamp: -1 }).limit(50);
    res.json(messages.reverse());
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch messages' });
  }
});

app.post('/api/upload', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No file uploaded' });
    }

    const { username } = req.body;
    
    const message = new Message({
      username: username || 'Anonymous',
      content: `Shared a file: ${req.file.originalname}`,
      type: 'file',
      fileName: req.file.originalname,
      fileSize: req.file.size,
      filePath: req.file.path
    });

    await message.save();

    // Emit the file message to all connected clients
    io.emit('message', {
      _id: message._id,
      username: message.username,
      content: message.content,
      timestamp: message.timestamp,
      type: message.type,
      fileName: message.fileName,
      fileSize: message.fileSize,
      downloadUrl: `/uploads/${req.file.filename}`
    });

    res.json({
      message: 'File uploaded successfully',
      downloadUrl: `/uploads/${req.file.filename}`,
      fileName: req.file.originalname,
      fileSize: req.file.size
    });
  } catch (error) {
    console.error('Upload error:', error);
    res.status(500).json({ error: 'Failed to upload file' });
  }
});

// File download route with streaming
app.get('/download/:filename', (req, res) => {
  const filename = req.params.filename;
  const filePath = path.join(__dirname, 'uploads', filename);
  
  if (!fs.existsSync(filePath)) {
    return res.status(404).json({ error: 'File not found' });
  }

  const stat = fs.statSync(filePath);
  const fileSize = stat.size;
  const range = req.headers.range;

  if (range) {
    // Support for range requests (streaming)
    const parts = range.replace(/bytes=/, "").split("-");
    const start = parseInt(parts[0], 10);
    const end = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;
    const chunksize = (end - start) + 1;
    
    const file = fs.createReadStream(filePath, { start, end });
    const head = {
      'Content-Range': `bytes ${start}-${end}/${fileSize}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': chunksize,
      'Content-Type': 'application/octet-stream',
    };
    
    res.writeHead(206, head);
    file.pipe(res);
  } else {
    // Normal download
    const head = {
      'Content-Length': fileSize,
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': `attachment; filename="${filename}"`
    };
    
    res.writeHead(200, head);
    fs.createReadStream(filePath).pipe(res);
  }
});

// Socket.IO connection handling
io.on('connection', (socket) => {
  console.log('A user connected:', socket.id);

  // Handle user joining
  socket.on('join', async (username) => {
    socket.username = username;
    
    // Update user online status
    try {
      await User.findOneAndUpdate(
        { username },
        { isOnline: true, lastSeen: new Date() },
        { upsert: true }
      );
    } catch (error) {
      console.error('Error updating user status:', error);
    }

    // Broadcast user joined
    socket.broadcast.emit('userJoined', username);
    
    // Send recent messages to the new user
    try {
      const recentMessages = await Message.find().sort({ timestamp: -1 }).limit(50);
      socket.emit('messageHistory', recentMessages.reverse());
    } catch (error) {
      console.error('Error fetching message history:', error);
    }
  });

  // Handle new messages
  socket.on('message', async (data) => {
    try {
      const message = new Message({
        username: data.username,
        content: data.content,
        type: 'text'
      });

      await message.save();

      // Broadcast message to all connected clients
      io.emit('message', {
        _id: message._id,
        username: message.username,
        content: message.content,
        timestamp: message.timestamp,
        type: message.type
      });
    } catch (error) {
      console.error('Error saving message:', error);
    }
  });

  // Handle typing indicators
  socket.on('typing', (data) => {
    socket.broadcast.emit('typing', data);
  });

  socket.on('stopTyping', (data) => {
    socket.broadcast.emit('stopTyping', data);
  });

  // Handle disconnection
  socket.on('disconnect', async () => {
    console.log('User disconnected:', socket.id);
    
    if (socket.username) {
      // Update user offline status
      try {
        await User.findOneAndUpdate(
          { username: socket.username },
          { isOnline: false, lastSeen: new Date() }
        );
      } catch (error) {
        console.error('Error updating user status on disconnect:', error);
      }

      // Broadcast user left
      socket.broadcast.emit('userLeft', socket.username);
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Server is running on port ${PORT}`);
  console.log(`Visit http://localhost:${PORT} to access the chat application`);
});
