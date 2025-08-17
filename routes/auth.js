const express = require('express');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const auth = require('../middleware/auth');

const router = express.Router();

// Register new user
router.post('/register', async (req, res) => {
  try {
    const { username, email, password } = req.body;

    // Validation
    if (!username || !email || !password) {
      return res.status(400).json({ 
        error: 'Please provide username, email, and password' 
      });
    }

    if (password.length < 6) {
      return res.status(400).json({ 
        error: 'Password must be at least 6 characters long' 
      });
    }

    // Check if user already exists
    const existingUser = await User.findOne({
      $or: [{ email }, { username }]
    });

    if (existingUser) {
      return res.status(400).json({ 
        error: 'User with this email or username already exists' 
      });
    }

    // Create new user
    const user = new User({ username, email, password });
    await user.save();

    // Generate JWT token
    const token = jwt.sign(
      { userId: user._id },
      process.env.JWT_SECRET || 'fallback-secret-key',
      { expiresIn: '7d' }
    );

    res.status(201).json({
      message: 'User created successfully',
      token,
      user: {
        id: user._id,
        username: user.username,
        email: user.email,
        avatar: user.getAvatarColor(),
        createdAt: user.createdAt
      }
    });
  } catch (error) {
    console.error('Registration error:', error);
    res.status(500).json({ error: 'Server error during registration' });
  }
});

// Login user
router.post('/login', async (req, res) => {
  try {
    const { email, password, clearOldAccount } = req.body;

    // Validation
    if (!email || !password) {
      return res.status(400).json({ 
        error: 'Please provide email and password' 
      });
    }

    // Find user by email
    const user = await User.findOne({ email: email.toLowerCase() });

    if (!user) {
      return res.status(400).json({ 
        error: 'Invalid credentials' 
      });
    }

    // Check password
    const isMatch = await user.comparePassword(password);
    if (!isMatch) {
      return res.status(400).json({ 
        error: 'Invalid credentials' 
      });
    }

    // Clear old account data if requested
    if (clearOldAccount) {
      // Remove old messages from this user
      const Message = require('../models/Message');
      await Message.deleteMany({ userId: user._id });
      
      // Reset user data but keep the account
      user.lastSeen = new Date();
      user.isOnline = false;
      user.socketId = null;
      await user.save();
    }

    // Generate JWT token
    const token = jwt.sign(
      { userId: user._id },
      process.env.JWT_SECRET || 'fallback-secret-key',
      { expiresIn: '7d' }
    );

    // Update user status
    user.isOnline = true;
    user.lastSeen = new Date();
    await user.save();

    res.json({
      message: clearOldAccount ? 'Login successful - old data cleared' : 'Login successful',
      token,
      user: {
        id: user._id,
        username: user.username,
        email: user.email,
        avatar: user.getAvatarColor(),
        createdAt: user.createdAt,
        dataCleared: !!clearOldAccount
      }
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: 'Server error during login' });
  }
});

// Logout user
router.post('/logout', auth, async (req, res) => {
  try {
    const user = await User.findById(req.user._id);
    if (user) {
      user.isOnline = false;
      user.lastSeen = new Date();
      user.socketId = null;
      await user.save();
    }

    res.json({ message: 'Logged out successfully' });
  } catch (error) {
    console.error('Logout error:', error);
    res.status(500).json({ error: 'Server error during logout' });
  }
});

// Get current user
router.get('/me', auth, async (req, res) => {
  try {
    const user = await User.findById(req.user._id);
    res.json({
      user: {
        id: user._id,
        username: user.username,
        email: user.email,
        avatar: user.getAvatarColor(),
        isOnline: user.isOnline,
        lastSeen: user.lastSeen,
        createdAt: user.createdAt
      }
    });
  } catch (error) {
    console.error('Get user error:', error);
    res.status(500).json({ error: 'Server error fetching user data' });
  }
});

// Delete account and all associated data
router.delete('/account', auth, async (req, res) => {
  try {
    const userId = req.user._id;
    
    // Delete all messages from this user
    const Message = require('../models/Message');
    await Message.deleteMany({ userId });
    
    // Delete the user account
    await User.findByIdAndDelete(userId);
    
    res.json({ message: 'Account and all associated data deleted successfully' });
  } catch (error) {
    console.error('Delete account error:', error);
    res.status(500).json({ error: 'Server error deleting account' });
  }
});

// Clear all messages for current user
router.post('/clear-messages', auth, async (req, res) => {
  try {
    const Message = require('../models/Message');
    await Message.deleteMany({ userId: req.user._id });
    
    res.json({ message: 'All your messages have been cleared' });
  } catch (error) {
    console.error('Clear messages error:', error);
    res.status(500).json({ error: 'Server error clearing messages' });
  }
});

// Get online users
router.get('/online-users', auth, async (req, res) => {
  try {
    const onlineUsers = await User.find({ isOnline: true })
      .select('username email lastSeen')
      .sort({ lastSeen: -1 });
    
    const usersWithAvatars = onlineUsers.map(user => ({
      id: user._id,
      username: user.username,
      email: user.email,
      avatar: user.getAvatarColor(),
      lastSeen: user.lastSeen
    }));

    res.json({ onlineUsers: usersWithAvatars });
  } catch (error) {
    console.error('Get online users error:', error);
    res.status(500).json({ error: 'Server error fetching online users' });
  }
});

module.exports = router;
