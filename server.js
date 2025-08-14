const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const multer = require('multer');
require('dotenv').config();

const app = express();

// Middleware
app.use(cors({
  origin: process.env.CORS_ORIGIN || 'http://localhost:3000',
  credentials: true
}));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// MongoDB Connection
mongoose.connect(process.env.MONGODB_URI, {
  useNewUrlParser: true,
  useUnifiedTopology: true,
})
.then(() => console.log('Connected to MongoDB Atlas'))
.catch(err => console.error('MongoDB connection error:', err));

// Schemas
const participantSchema = new mongoose.Schema({
  name: { type: String, required: true, unique: true },
  image: String, // base64 encoded image
  createdAt: { type: Date, default: Date.now }
});

const historySchema = new mongoose.Schema({
  personName: { type: String, required: true },
  pickedAt: { type: Date, default: Date.now },
  month: { type: String, required: true } // e.g. "2025-8"
});

const Participant = mongoose.model('Participant', participantSchema);
const History = mongoose.model('History', historySchema);

// Helper function to get current month key
function getMonthKey() {
  const now = new Date();
  return `${now.getFullYear()}-${now.getMonth() + 1}`;
}

// Admin authentication middleware
function authenticateAdmin(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'No token provided' });
  }
  
  const token = authHeader.substring(7);
  if (token !== process.env.ADMIN_TOKEN) {
    return res.status(403).json({ error: 'Invalid admin token' });
  }
  
  next();
}

// Routes

// Admin login
app.post('/api/admin/login', (req, res) => {
  const { password } = req.body;
  const adminPassword = process.env.ADMIN_PASSWORD || 'admin123';
  
  if (password === adminPassword) {
    res.json({ 
      success: true, 
      token: process.env.ADMIN_TOKEN,
      message: 'Login successful' 
    });
  } else {
    res.status(401).json({ 
      success: false, 
      message: 'Incorrect password' 
    });
  }
});

// Get all participants (Admin only)
app.get('/api/admin/participants', authenticateAdmin, async (req, res) => {
  try {
    const participants = await Participant.find().sort({ createdAt: 1 });
    res.json(participants);
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch participants' });
  }
});

// Add participant (Admin only)
app.post('/api/admin/participants', authenticateAdmin, async (req, res) => {
  try {
    const { name, image } = req.body;
    
    if (!name || !name.trim()) {
      return res.status(400).json({ error: 'Name is required' });
    }

    const existingParticipant = await Participant.findOne({ name: name.trim() });
    if (existingParticipant) {
      return res.status(409).json({ error: 'Participant already exists' });
    }

    const participant = new Participant({
      name: name.trim(),
      image: image || null
    });

    await participant.save();
    res.status(201).json(participant);
  } catch (error) {
    if (error.code === 11000) {
      res.status(409).json({ error: 'Participant already exists' });
    } else {
      res.status(500).json({ error: 'Failed to add participant' });
    }
  }
});

// Delete participant (Admin only)
app.delete('/api/admin/participants/:id', authenticateAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const participant = await Participant.findByIdAndDelete(id);
    
    if (!participant) {
      return res.status(404).json({ error: 'Participant not found' });
    }

    // Also remove from history
    await History.deleteMany({ personName: participant.name });
    
    res.json({ message: 'Participant deleted successfully' });
  } catch (error) {
    res.status(500).json({ error: 'Failed to delete participant' });
  }
});

// Pick random participant (Admin only)
app.post('/api/admin/pick', authenticateAdmin, async (req, res) => {
  try {
    const monthKey = getMonthKey();
    
    // Check if already picked for this month
    const existingPick = await History.findOne({ month: monthKey });
    if (existingPick) {
      const participant = await Participant.findOne({ name: existingPick.personName });
      return res.json({
        alreadyPicked: true,
        winner: {
          name: existingPick.personName,
          image: participant?.image || null,
          pickedAt: existingPick.pickedAt
        },
        message: 'Already picked for this month'
      });
    }

    // Get all participants
    const allParticipants = await Participant.find();
    if (allParticipants.length === 0) {
      return res.status(400).json({ error: 'No participants available' });
    }

    // Get already picked participants (from all months)
    const pickedHistory = await History.find();
    const alreadyPicked = pickedHistory.map(h => h.personName);
    
    // Filter available participants
    const available = allParticipants.filter(p => !alreadyPicked.includes(p.name));
    
    // If no one available, reset and pick from all
    if (available.length === 0) {
      await History.deleteMany({}); // Reset all history
      const winner = allParticipants[Math.floor(Math.random() * allParticipants.length)];
      
      // Save new pick
      const newHistory = new History({
        personName: winner.name,
        month: monthKey
      });
      await newHistory.save();
      
      return res.json({
        winner: {
          name: winner.name,
          image: winner.image,
          pickedAt: newHistory.pickedAt
        },
        message: 'All participants had been picked. Reset completed and new winner selected!',
        reset: true
      });
    }

    // Pick random from available
    const winner = available[Math.floor(Math.random() * available.length)];
    
    // Save pick to history
    const newHistory = new History({
      personName: winner.name,
      month: monthKey
    });
    await newHistory.save();

    res.json({
      winner: {
        name: winner.name,
        image: winner.image,
        pickedAt: newHistory.pickedAt
      },
      message: `Picked: ${winner.name}`
    });
  } catch (error) {
    res.status(500).json({ error: 'Failed to pick participant' });
  }
});

// Get current month's winner (Public)
app.get('/api/viewer/current', async (req, res) => {
  try {
    const monthKey = getMonthKey();
    const currentPick = await History.findOne({ month: monthKey });
    
    if (!currentPick) {
      return res.json({ message: 'No winner picked for this month yet' });
    }

    const participant = await Participant.findOne({ name: currentPick.personName });
    
    res.json({
      personName: currentPick.personName,
      pickedAt: currentPick.pickedAt,
      image: participant?.image || null,
      month: monthKey
    });
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch current winner' });
  }
});

// Get pick history (Public)
app.get('/api/viewer/history', async (req, res) => {
  try {
    const history = await History.find().sort({ pickedAt: -1 });
    
    // Enrich with participant images
    const enrichedHistory = await Promise.all(
      history.map(async (pick) => {
        const participant = await Participant.findOne({ name: pick.personName });
        return {
          personName: pick.personName,
          pickedAt: pick.pickedAt,
          month: pick.month,
          image: participant?.image || null
        };
      })
    );
    
    res.json(enrichedHistory);
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch history' });
  }
});

// Reset everything (Admin only)
app.delete('/api/admin/reset', authenticateAdmin, async (req, res) => {
  try {
    await Promise.all([
      Participant.deleteMany({}),
      History.deleteMany({})
    ]);
    
    res.json({ message: 'All data reset successfully' });
  } catch (error) {
    res.status(500).json({ error: 'Failed to reset data' });
  }
});

// Reset only picks (Admin only)
app.delete('/api/admin/reset-picks', authenticateAdmin, async (req, res) => {
  try {
    await History.deleteMany({});
    res.json({ message: 'All picks reset successfully' });
  } catch (error) {
    res.status(500).json({ error: 'Failed to reset picks' });
  }
});

// Health check
app.get('/api/health', (req, res) => {
  res.json({ 
    status: 'OK', 
    timestamp: new Date().toISOString(),
    environment: process.env.NODE_ENV 
  });
});

// Error handling middleware
app.use((error, req, res, next) => {
  console.error('Unhandled error:', error);
  res.status(500).json({ error: 'Internal server error' });
});

// 404 handler
app.use('*', (req, res) => {
  res.status(404).json({ error: 'Route not found' });
});

const PORT = process.env.PORT || 8081;
app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
  console.log(`Environment: ${process.env.NODE_ENV}`);
});