const express = require('express');
const mongoose = require('mongoose');
const bcrypt = require('bcrypt');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const cors = require('cors');
const bodyParser = require('body-parser');
const { rateLimit } = require('express-rate-limit');
const path = require('path');
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 3000;

// Secret used to sign login tokens. Without one in .env, a random secret is
// used, so everyone has to log in again whenever the server restarts.
const JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(32).toString('hex');
if (!process.env.JWT_SECRET) {
  console.warn('[SYS] JWT_SECRET is not set. Logins will reset when the server restarts.');
}

// A hosted server must have its own admin password. On a laptop, the demo
// password is used unless ADMIN_PASSWORD is set.
const isProduction = process.env.NODE_ENV === 'production';
const DEMO_PASSWORD = 'password123';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || (isProduction ? null : DEMO_PASSWORD);

// The venues and hourly slots (9 AM to 6 PM) shown on the booking page
const VENUES = ['Satyajit Ray Hall', 'Homi J Bhabha Hall', 'Multipurpose Hall', 'Grand Stairs'];
const SLOT_COUNT = 9;

// Middleware
if (isProduction) {
  // The host's proxy sits in front of the app, so read the visitor's IP from it
  app.set('trust proxy', 1);
}
app.use(cors());
app.use('/api', rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 300,
  skip: (req) => req.path === '/health', // the host checks this route all the time
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many requests. Please try again in a few minutes.' }
}));
app.use(bodyParser.json());
app.use(bodyParser.urlencoded({ extended: true }));
app.use(express.static(__dirname));

// MongoDB Connection
const mongoUri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/clubbed';

mongoose
  .connect(mongoUri, process.env.MONGODB_DB ? { dbName: process.env.MONGODB_DB } : {})
  .then(async () => {
    console.log('[SYS] Connected to MongoDB successfully');
    await initializeDatabase();
  })
  .catch((err) => {
    console.error('[SYS] MongoDB connection failed:', err);
    process.exit(1);
  });

// ======== Schemas & Models ========
const userSchema = new mongoose.Schema({
  username: { type: String, unique: true, required: true, trim: true },
  password: { type: String, required: true },
  role: {
    type: String,
    enum: ['user', 'president', 'admin'],
    default: 'user'
  },
  course: { type: String },
  year: { type: String },
  clubId: { type: mongoose.Schema.Types.ObjectId, ref: 'Club' },
  createdAt: { type: Date, default: Date.now }
});

const clubSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  tagline: { type: String },
  logoUrl: { type: String },
  about: { type: String },
  contactEmail: { type: String },
  socialLinks: { type: Map, of: String },
  presidentId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  coreTeam: [
    {
      name: { type: String },
      domain: { type: String }
    }
  ],
  mediaReels: [{ type: String }],
  photoGallery: [{ type: String }],
  achievements: [{ type: mongoose.Schema.Types.Mixed }],
  eventRecords: [{ type: mongoose.Schema.Types.Mixed }],
  dashboardContent: { type: Map, of: mongoose.Schema.Types.Mixed, default: {} },
  createdAt: { type: Date, default: Date.now }
});

const eventSchema = new mongoose.Schema({
  title: { type: String, required: true, trim: true },
  hostClubId: { type: mongoose.Schema.Types.ObjectId, ref: 'Club' },
  description: { type: String },
  startDate: { type: Date },
  endDate: { type: Date },
  venueId: { type: mongoose.Schema.Types.ObjectId, ref: 'Venue' },
  imageUrl: { type: String },
  priceTier: { type: String },
  status: { type: String, enum: ['upcoming', 'past'] },
  registrationLink: { type: String }
});

const announcementSchema = new mongoose.Schema({
  title: { type: String, required: true, trim: true },
  description: { type: String },
  hostClubId: { type: mongoose.Schema.Types.ObjectId, ref: 'Club' },
  type: { type: String, enum: ['volunteer', 'recruitment', 'general'] },
  dateInfo: { type: String },
  applyLink: { type: String },
  isActive: { type: Boolean, default: true },
  createdAt: { type: Date, default: Date.now }
});

const venueSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  capacity: { type: Number },
  features: [{ type: String }],
  isActive: { type: Boolean, default: true }
});

const bookingSchema = new mongoose.Schema({
  venueId: { type: mongoose.Schema.Types.ObjectId, ref: 'Venue', required: true },
  clubId: { type: mongoose.Schema.Types.ObjectId, ref: 'Club', required: true },
  bookedByPresidentId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  associatedEventId: { type: mongoose.Schema.Types.ObjectId, ref: 'Event' },
  bookingDate: { type: Date, required: true },
  timeSlotIndex: { type: Number, required: true },
  status: {
    type: String,
    enum: ['pending', 'approved', 'rejected', 'confirmed'],
    default: 'pending'
  }
});

const User = mongoose.model('User', userSchema);
const Club = mongoose.model('Club', clubSchema);
const Event = mongoose.model('Event', eventSchema);
const Announcement = mongoose.model('Announcement', announcementSchema);
const Venue = mongoose.model('Venue', venueSchema);
const Booking = mongoose.model('Booking', bookingSchema);

async function initializeDatabase() {
  try {
    let chiptechClub = await Club.findOne({ name: 'Chiptech' });
    if (!chiptechClub) {
      chiptechClub = await Club.create({ name: 'Chiptech' });
    }

    await setUpAdmin();

    // Create the demo accounts if they are missing, and repair the club link if needed.
    let presidentUser = await User.findOne({ username: 'chiptech_prez' });
    if (!presidentUser) {
      presidentUser = await User.create({
        username: 'chiptech_prez',
        password: await bcrypt.hash(DEMO_PASSWORD, 10),
        role: 'president',
        clubId: chiptechClub._id
      });
    }

    if (!presidentUser.clubId || presidentUser.clubId.toString() !== chiptechClub._id.toString()) {
      presidentUser.clubId = chiptechClub._id;
      await presidentUser.save();
    }

    const testUser = await User.findOne({ username: 'testuser' });
    if (!testUser) {
      await User.create({
        username: 'testuser',
        password: await bcrypt.hash(DEMO_PASSWORD, 10),
        course: 'BTech',
        year: '2',
        role: 'user'
      });
    }

    if (!chiptechClub.presidentId || chiptechClub.presidentId.toString() !== presidentUser._id.toString()) {
      chiptechClub.presidentId = presidentUser._id;
      await chiptechClub.save();
    }
  } catch (error) {
    console.error('Database initialization failed:', error);
  }
}

// Creates the superadmin account. If ADMIN_PASSWORD is set, it is always the
// admin's password, so changing the setting changes the login.
async function setUpAdmin() {
  const admin = await User.findOne({ username: 'superadmin' });

  if (!admin) {
    if (!ADMIN_PASSWORD) {
      console.warn('[SYS] ADMIN_PASSWORD is not set, so no admin account was created.');
      return;
    }
    await User.create({
      username: 'superadmin',
      password: await bcrypt.hash(ADMIN_PASSWORD, 10),
      role: 'admin'
    });
    return;
  }

  if (process.env.ADMIN_PASSWORD && !(await bcrypt.compare(ADMIN_PASSWORD, admin.password))) {
    admin.password = await bcrypt.hash(ADMIN_PASSWORD, 10);
    await admin.save();
    console.log('[SYS] Admin password updated from ADMIN_PASSWORD');
  }
}

// ============ AUTHENTICATION ============
function createToken(user) {
  return jwt.sign({ userId: user._id.toString() }, JWT_SECRET, { expiresIn: '1d' });
}

// Checks the login token and loads the user from the database, so the role
// always comes from the server and never from the request.
async function requireLogin(req, res, next) {
  const [scheme, token] = (req.headers.authorization || '').split(' ');

  let payload;
  try {
    if (scheme !== 'Bearer') {
      throw new Error('Missing token');
    }
    payload = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
  } catch (error) {
    return res.status(401).json({ success: false, message: 'Please log in again' });
  }

  try {
    const user = await User.findById(payload.userId).populate('clubId');
    if (!user) {
      return res.status(401).json({ success: false, message: 'Please log in again' });
    }
    req.user = user;
    return next();
  } catch (error) {
    console.error('Authentication error:', error);
    return res.status(500).json({ success: false, message: 'Server error' });
  }
}

// Use after requireLogin to allow only certain roles.
function requireRole(roles, message) {
  return (req, res, next) => {
    if (!roles.includes(req.user.role)) {
      console.warn(`[AUTH] Unauthorized access attempt - ${req.method} ${req.path} by role: ${req.user.role}`);
      return res.status(403).json({ success: false, message });
    }
    return next();
  };
}

// ============ USER SIGNUP ============
app.post('/api/user/signup', async (req, res) => {
  try {
    const { username, course, year, password, confirm_password } = req.body;

    if (!username || !course || !year || !password || !confirm_password) {
      return res.status(400).json({
        success: false,
        message: 'All fields are required'
      });
    }

    if (password !== confirm_password) {
      return res.status(400).json({
        success: false,
        message: 'Passwords do not match'
      });
    }

    if (password.length < 6) {
      return res.status(400).json({
        success: false,
        message: 'Password must be at least 6 characters long'
      });
    }

    const existingUser = await User.findOne({ username });
    if (existingUser) {
      console.warn(`[WARN] Signup Conflict: Username ${username} already exists`);
      return res.status(409).json({
        success: false,
        message: 'Username already exists'
      });
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    const newUser = await User.create({
      username,
      course,
      year,
      password: hashedPassword,
      role: 'user'
    });

    return res.status(201).json({
      success: true,
      message: 'Account created successfully',
      userId: newUser._id
    });
  } catch (error) {
    console.error('Signup error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error'
    });
  }
});

// ============ USER LOGIN ============
app.post('/api/user/login', async (req, res) => {
  try {
    const { username, course, year, password } = req.body;

    if (!username || !course || !year || !password) {
      return res.status(400).json({
        success: false,
        message: 'All fields are required'
      });
    }

    const user = await User.findOne({ username, course, year, role: 'user' });
    if (!user) {
      console.warn(`[AUTH][WARN] Invalid credentials attempt for username: ${username}`);
      return res.status(401).json({
        success: false,
        message: 'Invalid credentials'
      });
    }

    const passwordMatch = await bcrypt.compare(password, user.password);
    if (!passwordMatch) {
      console.warn(`[AUTH][WARN] Invalid credentials attempt for username: ${username}`);
      return res.status(401).json({
        success: false,
        message: 'Invalid credentials'
      });
    }

    console.log(`[AUTH] User login successful - Username: ${username}, Role: user`);
    return res.status(200).json({
      success: true,
      message: 'Login successful',
      token: createToken(user),
      user: {
        id: user._id,
        username: user.username,
        course: user.course,
        year: user.year,
        role: user.role,
        type: 'user'
      }
    });
  } catch (error) {
    console.error('Login error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error'
    });
  }
});

// ============ ADMIN LOGIN ============
app.post('/api/admin/login', async (req, res) => {
  try {
    const { admin_username, admin_password } = req.body;

    if (!admin_username || !admin_password) {
      return res.status(400).json({
        success: false,
        message: 'Username and password are required'
      });
    }

    const admin = await User.findOne({
      username: admin_username,
      role: 'admin'
    }).populate('clubId');

    if (!admin) {
      console.warn(`[AUTH][WARN] Invalid credentials attempt for username: ${admin_username}`);
      return res.status(401).json({
        success: false,
        message: 'Invalid admin credentials'
      });
    }

    const passwordMatch = await bcrypt.compare(admin_password, admin.password);
    if (!passwordMatch) {
      console.warn(`[AUTH][WARN] Invalid credentials attempt for username: ${admin_username}`);
      return res.status(401).json({
        success: false,
        message: 'Invalid admin credentials'
      });
    }

    console.log(`[AUTH] Admin login successful - Username: ${admin_username}, Role: admin`);
    return res.status(200).json({
      success: true,
      message: 'Admin login successful',
      token: createToken(admin),
      admin: {
        id: admin._id,
        username: admin.username,
        role: admin.role,
        clubId: admin.clubId ? admin.clubId._id : null,
        clubName: admin.clubId ? admin.clubId.name : null,
        type: 'admin'
      }
    });
  } catch (error) {
    console.error('Admin login error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error'
    });
  }
});

// ============ PRESIDENT LOGIN ============
app.post('/api/president/login', async (req, res) => {
  try {
    const { president_username, president_password, club } = req.body;

    if (!president_username || !president_password) {
      return res.status(400).json({
        success: false,
        message: 'Username and password are required'
      });
    }

    const president = await User.findOne({
      username: president_username,
      role: 'president'
    }).populate('clubId');

    if (!president) {
      console.warn(`[AUTH][WARN] Invalid credentials attempt for username: ${president_username}`);
      return res.status(401).json({
        success: false,
        message: 'Invalid president credentials'
      });
    }

    const requestedClub = typeof club === 'string' ? club.trim().toLowerCase() : '';
    const presidentClubName = president.clubId && president.clubId.name
      ? president.clubId.name.trim().toLowerCase()
      : '';

    if (requestedClub && presidentClubName !== requestedClub) {
      console.warn(`[SECURITY][WARN] President ${president_username} attempted to log into wrong club: ${requestedClub}`);
      return res.status(401).json({
        success: false,
        message: 'Invalid president credentials'
      });
    }

    const passwordMatch = await bcrypt.compare(president_password, president.password);
    if (!passwordMatch) {
      console.warn(`[AUTH][WARN] Invalid credentials attempt for username: ${president_username}`);
      return res.status(401).json({
        success: false,
        message: 'Invalid president credentials'
      });
    }

    console.log(`[AUTH] President login successful - Username: ${president_username}, Role: president`);
    return res.status(200).json({
      success: true,
      message: 'President login successful',
      token: createToken(president),
      president: {
        id: president._id,
        username: president.username,
        role: president.role,
        clubId: president.clubId ? president.clubId._id : null,
        clubName: president.clubId ? president.clubId.name : null,
        type: 'president'
      }
    });
  } catch (error) {
    console.error('President login error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error'
    });
  }
});

// ============ ADMIN/PRESIDENT SIGNUP (admins only) ============
app.post('/api/admin/signup', requireLogin, requireRole(['admin'], 'Only admins can create admin or president accounts'), async (req, res) => {
  try {
    const { admin_username, admin_password, role, club } = req.body;

    if (!admin_username || !admin_password || !role) {
      return res.status(400).json({
        success: false,
        message: 'Username, password and role are required'
      });
    }

    if (!['admin', 'president'].includes(role)) {
      return res.status(400).json({
        success: false,
        message: 'Role must be admin or president'
      });
    }

    if (admin_password.length < 6) {
      return res.status(400).json({
        success: false,
        message: 'Password must be at least 6 characters long'
      });
    }

    const existing = await User.findOne({ username: admin_username });
    if (existing) {
      return res.status(409).json({
        success: false,
        message: 'Username already exists'
      });
    }

    let clubDoc = null;
    if (club) {
      clubDoc = await Club.findOne({ name: club });
    }

    const hashedPassword = await bcrypt.hash(admin_password, 10);
    const created = await User.create({
      username: admin_username,
      password: hashedPassword,
      role,
      clubId: clubDoc ? clubDoc._id : undefined
    });

    return res.status(201).json({
      success: true,
      message: `${role} account created successfully`,
      userId: created._id
    });
  } catch (error) {
    console.error('Admin signup error:', error);
    return res.status(500).json({ success: false, message: 'Server error' });
  }
});

// ============ BOOKING ROUTES ============
app.post('/api/bookings', requireLogin, requireRole(['president', 'admin'], 'Only presidents or admins can create bookings'), async (req, res) => {
  try {
    const requester = req.user;
    const { venueName, bookingDate, timeSlotIndex, clubName } = req.body;

    if (!venueName || !bookingDate || timeSlotIndex === undefined) {
      return res.status(400).json({
        success: false,
        message: 'venueName, bookingDate and timeSlotIndex are required'
      });
    }

    if (!VENUES.includes(venueName) || !Number.isInteger(timeSlotIndex) || timeSlotIndex < 0 || timeSlotIndex >= SLOT_COUNT) {
      return res.status(400).json({ success: false, message: 'Unknown venue or time slot' });
    }

    const isAdmin = requester.role === 'admin';
    const targetStatus = isAdmin ? 'confirmed' : 'pending';

    let bookingClubId = requester.clubId ? requester.clubId._id : null;
    if (!bookingClubId && isAdmin) {
      let bookingClub = null;
      if (clubName && typeof clubName === 'string') {
        bookingClub = await Club.findOne({ name: clubName.trim() });
      }
      if (!bookingClub) {
        bookingClub = await Club.findOne({ name: 'Chiptech' });
      }
      if (!bookingClub) {
        bookingClub = await Club.create({ name: 'Chiptech' });
      }
      bookingClubId = bookingClub._id;
    }

    if (!bookingClubId) {
      return res.status(400).json({
        success: false,
        message: 'Requester is not linked to any club'
      });
    }

    let venue = await Venue.findOne({ name: venueName });
    if (!venue) {
      venue = await Venue.create({ name: venueName, isActive: true });
    }

    const normalizedDate = new Date(bookingDate);
    if (Number.isNaN(normalizedDate.getTime())) {
      return res.status(400).json({ success: false, message: 'Invalid bookingDate' });
    }

    const existingOccupied = await Booking.findOne({
      venueId: venue._id,
      bookingDate: normalizedDate,
      timeSlotIndex,
      status: { $in: ['pending', 'approved', 'confirmed'] }
    });

    if (existingOccupied) {
      console.warn(`[WARN] Booking Conflict: Venue ${venueName} is already occupied for this slot`);
      return res.status(409).json({
        success: false,
        message: 'This slot is already booked or waiting for approval'
      });
    }

    const booking = await Booking.create({
      venueId: venue._id,
      clubId: bookingClubId,
      bookedByPresidentId: requester.role === 'president' ? requester._id : undefined,
      bookingDate: normalizedDate,
      timeSlotIndex,
      status: targetStatus
    });

    console.log(`[ACTION] Booking requested - User ID: ${requester._id}, Venue Name: ${venueName}`);
    return res.status(201).json({
      success: true,
      message: isAdmin ? 'Booking confirmed successfully.' : 'Booking requested. Pending Admin approval.',
      bookingId: booking._id
    });
  } catch (error) {
    console.error('Create booking error:', error);
    return res.status(500).json({ success: false, message: 'Server error' });
  }
});

app.get('/api/bookings/pending', requireLogin, requireRole(['admin'], 'Only admins can view pending bookings'), async (req, res) => {
  try {
    const bookings = await Booking.find({ status: 'pending' })
      .populate('venueId', 'name')
      .populate('clubId', 'name')
      .populate('bookedByPresidentId', 'username')
      .sort({ bookingDate: 1, timeSlotIndex: 1 });

    return res.status(200).json({ success: true, bookings });
  } catch (error) {
    console.error('Fetch pending bookings error:', error);
    return res.status(500).json({ success: false, message: 'Server error' });
  }
});

app.get('/api/bookings/slots', requireLogin, requireRole(['admin', 'president'], 'Only admins or presidents can view booked slots'), async (req, res) => {
  try {
    const { venueName, bookingDate } = req.query;

    if (!venueName || !bookingDate) {
      return res.status(400).json({
        success: false,
        message: 'venueName and bookingDate are required'
      });
    }

    const venue = await Venue.findOne({ name: venueName });
    if (!venue) {
      return res.status(200).json({ success: true, bookings: [] });
    }

    const normalizedDate = new Date(bookingDate);
    if (Number.isNaN(normalizedDate.getTime())) {
      return res.status(400).json({ success: false, message: 'Invalid bookingDate' });
    }

    const bookings = await Booking.find({
      venueId: venue._id,
      bookingDate: normalizedDate,
      status: { $in: ['pending', 'approved', 'confirmed'] }
    })
      .select('timeSlotIndex status')
      .sort({ timeSlotIndex: 1 });

    return res.status(200).json({ success: true, bookings });
  } catch (error) {
    console.error('Fetch booking slots error:', error);
    return res.status(500).json({ success: false, message: 'Server error' });
  }
});

app.put('/api/bookings/:id/status', requireLogin, requireRole(['admin'], 'Only admins can update booking status'), async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;

    if (!status) {
      return res.status(400).json({ success: false, message: 'status is required' });
    }

    if (!['approved', 'rejected'].includes(status)) {
      return res.status(400).json({ success: false, message: 'status must be approved or rejected' });
    }

    if (!mongoose.Types.ObjectId.isValid(String(id))) {
      return res.status(400).json({ success: false, message: 'Invalid booking id' });
    }

    const booking = await Booking.findById(id);
    if (!booking) {
      return res.status(404).json({ success: false, message: 'Booking not found' });
    }

    booking.status = status;
    await booking.save();

    console.log(`[AUDIT] Booking status changed - Booking ID: ${id}, New Status: ${status}`);
    return res.status(200).json({ success: true, message: `Booking ${status} successfully` });
  } catch (error) {
    console.error('Update booking status error:', error);
    return res.status(500).json({ success: false, message: 'Server error' });
  }
});

app.put('/api/clubs/:clubName/content', requireLogin, requireRole(['admin', 'president'], 'Only admins or presidents can update club content'), async (req, res) => {
  try {
    const { clubName } = req.params;
    const requester = req.user;
    const { sectionTitle, headline, description } = req.body;

    if (!clubName || !sectionTitle) {
      return res.status(400).json({
        success: false,
        message: 'clubName and sectionTitle are required'
      });
    }

    const normalizeClubName = (value = '') =>
      value
        .toLowerCase()
        .replace(/\.rvu\b/g, '')
        .replace(/[^a-z0-9]/g, '');

    let club = null;
    if (requester.role === 'president') {
      if (!requester.clubId) {
        return res.status(403).json({
          success: false,
          message: 'President is not linked to any club'
        });
      }

      club = await Club.findById(requester.clubId._id || requester.clubId);
      if (!club) {
        return res.status(403).json({
          success: false,
          message: 'President club not found'
        });
      }

      // Security check: Ensure president can only update their own club
      const requestedClubNormalized = normalizeClubName(clubName);
      const presidentClubNormalized = normalizeClubName(club.name);

      if (requestedClubNormalized !== presidentClubNormalized) {
        console.warn(`[SECURITY][CRITICAL] Unauthorized Club Update Attempt: President ${requester.username} tried to modify club ${clubName}`);
        return res.status(403).json({
          success: false,
          message: 'You can only update your own club'
        });
      }
    } else {
      const requestedClub = normalizeClubName(clubName);
      const allClubs = await Club.find({});
      club = allClubs.find((item) => normalizeClubName(item.name) === requestedClub);

      if (!club) {
        club = await Club.create({ name: clubName });
      }
    }

    if (!club.dashboardContent || typeof club.dashboardContent.set !== 'function') {
      club.dashboardContent = new Map(Object.entries(club.dashboardContent || {}));
    }

    const sectionKey = sectionTitle.toLowerCase().replace(/[^a-z0-9]/g, '_');
    club.dashboardContent.set(sectionKey, {
      sectionTitle,
      headline: headline || '',
      description: description || '',
      updatedAt: new Date(),
      updatedBy: requester._id
    });

    await club.save();

    return res.status(200).json({
      success: true,
      message: 'Club content updated successfully',
      content: club.dashboardContent.get(sectionKey)
    });
  } catch (error) {
    console.error('Update club content error:', error);
    return res.status(500).json({ success: false, message: 'Server error' });
  }
});

// Test endpoint
app.get('/api/health', (req, res) => {
  res.json({ status: 'Server is running', timestamp: new Date() });
});

// Serve homepage on root URL
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

// Keep references to avoid no-unused-vars style warnings in some setups.
void Event;
void Announcement;
void Venue;
void Booking;

// Start server
app.listen(PORT, () => {
  console.log(`[SYS] Server is running on http://localhost:${PORT}`);
  console.log(`[SYS] API endpoints available at http://localhost:${PORT}/api`);
});
