/**
 * API Routes - REST API endpoints for the panel
 */

const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
let rateLimit;
let helmet;
try {
    rateLimit = require('express-rate-limit');
} catch {
    rateLimit = () => (_req, _res, next) => next();
}
try {
    helmet = require('helmet');
} catch {
    helmet = () => (_req, _res, next) => next();
}
const { Logger } = require('../utils/Logger');
const { userOperations, botOperations, statisticsOperations, playlistOperations, settingOperations, guildOperations, logOperations } = require('../database/db');
const { isAdmin, requireBotAccess, resolveSessionUser } = require('../utils/access');
const { normalizePresets, PresetValidationError } = require('../utils/presets');
const { getJwtSecret } = require('../utils/jwt-secret');
const { checkYtDlpHealth } = require('../bot/ytdlp');
const { metricsEnabled, requestMetricsMiddleware, createMetricsAuth, renderMetrics } = require('./metrics');
const { collectScopedStats } = require('./scoped-stats');

const logger = new Logger('API');

// Bots the caller may read: admins see every bot, others only their own.
function clampDays(value, fallback = 7) {
    const days = Number(value);
    return Number.isFinite(days) ? Math.min(Math.max(Math.trunc(days), 1), 365) : fallback;
}

function scopedBotList(req) {
    const allBots = req.app.get('botManager')?.getAllBots?.() || [];
    if (isAdmin(req.user)) return allBots;
    return allBots.filter(
        (bot) => Number(bot.createdBy ?? bot.created_by) === Number(req.user?.id)
    );
}

/**
 * Setup all API routes
 */
function setupRoutes(app) {
    const JWT_SECRET = getJwtSecret();
    const router = express.Router();
    const connectSrc = ["'self'", 'ws:', 'wss:'];
    if (process.env.FRONTEND_URL) connectSrc.push(process.env.FRONTEND_URL);
    const cspDirectives = process.env.NODE_ENV === 'production'
        ? {
            defaultSrc: ["'self'"],
            scriptSrc: ["'self'"],
            styleSrc: ["'self'", "'unsafe-inline'"],
            imgSrc: ["'self'", 'data:', 'https:'],
            mediaSrc: ["'self'", 'https:'],
            connectSrc,
            fontSrc: ["'self'", 'data:'],
            objectSrc: ["'none'"],
            baseUri: ["'self'"],
            frameAncestors: ["'none'"]
        }
        : {
            defaultSrc: ["'self'"],
            scriptSrc: ["'self'", "'unsafe-inline'", "'unsafe-eval'"],
            styleSrc: ["'self'", "'unsafe-inline'"],
            imgSrc: ["'self'", 'data:', 'https:'],
            mediaSrc: ["'self'", 'https:'],
            connectSrc: [...connectSrc, 'http://localhost:3000', 'http://localhost:4000'],
            fontSrc: ["'self'", 'data:'],
            objectSrc: ["'none'"],
            baseUri: ["'self'"],
            frameAncestors: ["'none'"]
        };
    app.use(helmet({ contentSecurityPolicy: { directives: cspDirectives } }));
    app.use(requestMetricsMiddleware());

    const windowMs = Number(process.env.RATE_LIMIT_WINDOW_MS) || 15 * 60 * 1000;
    const maxRequests = Number(process.env.RATE_LIMIT_MAX_REQUESTS) || 100;
    const apiLimiter = rateLimit({
        windowMs,
        max: maxRequests,
        standardHeaders: true,
        legacyHeaders: false,
        message: { success: false, error: 'Too many requests, try again later' }
    });
    const authLimiter = rateLimit({
        windowMs,
        max: Math.min(maxRequests, 30),
        standardHeaders: true,
        legacyHeaders: false,
        message: { success: false, error: 'Too many attempts, try again later' }
    });
    const metricsLimiter = rateLimit({
        windowMs,
        max: Math.max(maxRequests, 600),
        standardHeaders: true,
        legacyHeaders: false,
        message: { success: false, error: 'Too many requests, try again later' }
    });
    router.use(apiLimiter);

    // Authentication middleware
    const authMiddleware = (req, res, next) => {
        const token = req.headers.authorization?.split(' ')[1];
        
        if (!token) {
            return res.status(401).json({ success: false, error: 'No token provided' });
        }

        try {
            const decoded = jwt.verify(token, JWT_SECRET);
            const user = resolveSessionUser(decoded);
            if (!user) {
                return res.status(401).json({ success: false, error: 'Session is no longer valid' });
            }
            req.user = user;
            next();
        } catch (error) {
            return res.status(401).json({ success: false, error: 'Invalid token' });
        }
    };

    const adminMiddleware = (req, res, next) => {
        if (req.user?.role !== 'admin') {
            return res.status(403).json({ success: false, error: 'Admin only' });
        }
        next();
    };

    const registrationOpen = () => {
        const users = userOperations.count();
        if (users === 0) return true;
        return settingOperations.get('registration_open', '0') === '1';
    };

    // ==================== Metrics ====================

    /**
     * GET /metrics - Optional Prometheus export
     * Disabled unless METRICS_ENABLED=true. Uses METRICS_TOKEN when set,
     * otherwise falls back to a panel JWT.
     */
    app.get('/metrics', metricsLimiter, createMetricsAuth(authMiddleware), async (req, res) => {
        if (!metricsEnabled()) {
            return res.status(404).json({ success: false, error: 'Not found' });
        }

        try {
            const body = await renderMetrics({
                botManager: req.app.get('botManager'),
                checkYtDlp: req.app.get('ytDlpHealth') || checkYtDlpHealth
            });
            res.set('Cache-Control', 'no-store');
            res.set('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
            res.send(body);
        } catch (error) {
            logger.error('Metrics render failed:', error);
            res.status(500).json({ success: false, error: 'Metrics unavailable' });
        }
    });

    // ==================== Auth Routes ====================

    /**
     * POST /api/auth/register - Register new user
     */
    router.post('/auth/register', authLimiter, async (req, res) => {
        try {
            const { username, password, email } = req.body;

            if (!username || !password) {
                return res.status(400).json({ success: false, error: 'Username and password required' });
            }
            if (String(password).length < 8) {
                return res.status(400).json({ success: false, error: 'Password must be at least 8 characters' });
            }

            if (!registrationOpen()) {
                return res.status(403).json({
                    success: false,
                    error: 'Registration is closed. Ask an admin to open it from Settings → Users.'
                });
            }

            const existing = userOperations.getByUsername(username);
            if (existing) {
                return res.status(400).json({ success: false, error: 'Username already exists' });
            }

            const hashedPassword = await bcrypt.hash(password, 10);
            const users = userOperations.getAll();
            const role = users.length === 0 ? 'admin' : 'user';
            if (users.length === 0) {
                settingOperations.set('registration_open', '0');
            }
            
            const userId = userOperations.create(username, hashedPassword, email, role);

            // Generate token
            const token = jwt.sign({ id: userId, username, role }, JWT_SECRET, { expiresIn: '24h' });

            logger.info(`New user registered: ${username}`);

            res.json({
                success: true,
                token,
                user: { id: userId, username, email, role }
            });
        } catch (error) {
            logger.error('Registration error:', error);
            res.status(500).json({ success: false, error: 'Registration failed' });
        }
    });

    /**
     * POST /api/auth/login - Login user
     */
    router.post('/auth/login', authLimiter, async (req, res) => {
        try {
            const { username, password } = req.body;

            if (!username || !password) {
                return res.status(400).json({ success: false, error: 'Username and password required' });
            }

            const user = userOperations.getByUsername(username);
            if (!user) {
                return res.status(401).json({ success: false, error: 'Invalid credentials' });
            }

            const validPassword = await bcrypt.compare(password, user.password);
            if (!validPassword) {
                return res.status(401).json({ success: false, error: 'Invalid credentials' });
            }

            // Update last login
            userOperations.updateLastLogin(user.id);

            // Generate token
            const token = jwt.sign(
                { id: user.id, username: user.username, role: user.role },
                JWT_SECRET,
                { expiresIn: '24h' }
            );

            logger.info(`User logged in: ${username}`);

            res.json({
                success: true,
                token,
                user: {
                    id: user.id,
                    username: user.username,
                    email: user.email,
                    role: user.role
                }
            });
        } catch (error) {
            logger.error('Login error:', error);
            res.status(500).json({ success: false, error: 'Login failed' });
        }
    });

    /**
     * GET /api/auth/me - Get current user
     */
    router.get('/auth/me', authMiddleware, (req, res) => {
        const user = userOperations.getById(req.user.id);
        if (!user) {
            return res.status(404).json({ success: false, error: 'User not found' });
        }
        res.json({ success: true, user });
    });

    router.patch('/auth/profile', authMiddleware, (req, res) => {
        const username = String(req.body.username || '').trim();
        const email = String(req.body.email || '').trim();
        if (!username) {
            return res.status(400).json({ success: false, error: 'Username is required' });
        }
        // Login resolves an account by the first row with this username. A
        // duplicate would shadow whichever account sorts later, locking that
        // user out with the correct password, so profile renames must respect
        // the same uniqueness rule as registration and admin creation.
        const owner = userOperations.getByUsername(username);
        if (owner && Number(owner.id) !== Number(req.user.id)) {
            return res.status(400).json({ success: false, error: 'Username already exists' });
        }
        userOperations.updateProfile(req.user.id, username, email);
        res.json({ success: true, user: userOperations.getById(req.user.id) });
    });

    router.post('/auth/password', authMiddleware, async (req, res) => {
        const { currentPassword, newPassword } = req.body;
        if (!currentPassword || !newPassword) {
            return res.status(400).json({ success: false, error: 'Current and new password required' });
        }
        if (String(newPassword).length < 8) {
            return res.status(400).json({ success: false, error: 'Password must be at least 8 characters' });
        }
        const user = userOperations.getAuthById(req.user.id);
        if (!user || !(await bcrypt.compare(currentPassword, user.password))) {
            return res.status(401).json({ success: false, error: 'Current password is wrong' });
        }
        userOperations.updatePassword(req.user.id, await bcrypt.hash(newPassword, 10));
        res.json({ success: true });
    });

    router.get('/auth/registration', (_req, res) => {
        res.json({
            success: true,
            open: registrationOpen(),
            needsSetup: userOperations.count() === 0
        });
    });

    router.get('/users', authMiddleware, adminMiddleware, (_req, res) => {
        res.json({
            success: true,
            users: userOperations.getAll(),
            registrationOpen: settingOperations.get('registration_open', '0') === '1'
        });
    });

    router.post('/users', authMiddleware, adminMiddleware, async (req, res) => {
        try {
            const { username, password, email, role } = req.body;
            if (!username || !password) {
                return res.status(400).json({ success: false, error: 'Username and password required' });
            }
            if (String(password).length < 8) {
                return res.status(400).json({ success: false, error: 'Password must be at least 8 characters' });
            }
            if (userOperations.getByUsername(username)) {
                return res.status(400).json({ success: false, error: 'Username already exists' });
            }
            const hashedPassword = await bcrypt.hash(password, 10);
            const id = userOperations.create(username, hashedPassword, email || '', role === 'admin' ? 'admin' : 'user');
            res.json({ success: true, user: userOperations.getById(id) });
        } catch (error) {
            logger.error('Create user error:', error);
            res.status(500).json({ success: false, error: 'Failed to create user' });
        }
    });

    router.patch('/users/:id', authMiddleware, adminMiddleware, (req, res) => {
        const id = Number(req.params.id);
        const user = userOperations.getById(id);
        if (!user) return res.status(404).json({ success: false, error: 'User not found' });
        if (req.body.role) {
            if (user.role === 'admin' && req.body.role !== 'admin') {
                const admins = userOperations.getAll().filter((u) => u.role === 'admin');
                if (admins.length <= 1) {
                    return res.status(400).json({ success: false, error: 'Cannot demote the last admin' });
                }
            }
            userOperations.setRole(id, req.body.role === 'admin' ? 'admin' : 'user');
        }
        res.json({ success: true, user: userOperations.getById(id) });
    });

    router.delete('/users/:id', authMiddleware, adminMiddleware, (req, res) => {
        const id = Number(req.params.id);
        if (id === req.user.id) {
            return res.status(400).json({ success: false, error: 'You cannot delete your own account' });
        }
        const user = userOperations.getById(id);
        if (!user) return res.status(404).json({ success: false, error: 'User not found' });
        if (user.role === 'admin') {
            const admins = userOperations.getAll().filter((u) => u.role === 'admin');
            if (admins.length <= 1) {
                return res.status(400).json({ success: false, error: 'Cannot delete the last admin' });
            }
        }
        userOperations.delete(id);
        res.json({ success: true });
    });

    router.post('/settings/registration', authMiddleware, adminMiddleware, (req, res) => {
        const open = Boolean(req.body.open);
        settingOperations.set('registration_open', open ? '1' : '0');
        res.json({ success: true, registrationOpen: open });
    });

    // ==================== Bot Routes ====================

    /**
     * GET /api/bots - Get all bots
     */
    router.get('/bots', authMiddleware, (req, res) => {
        try {
            const botManager = req.app.get('botManager');
            let bots = botManager.getAllBots();
            if (!isAdmin(req.user)) {
                bots = bots.filter((bot) => Number(bot.createdBy) === Number(req.user.id) || Number(bot.created_by) === Number(req.user.id));
            }
            res.json({ success: true, bots });
        } catch (error) {
            logger.error('Error getting bots:', error);
            res.status(500).json({ success: false, error: 'Failed to get bots' });
        }
    });

    /**
     * GET /api/bots/:id - Get specific bot
     */
    router.get('/bots/:id', authMiddleware, (req, res) => {
        try {
            const access = requireBotAccess(req, req.params.id);
            if (access.error) return res.status(access.status).json({ success: false, error: access.error });
            const botManager = req.app.get('botManager');
            const bot = botManager.getBot(req.params.id);
            if (!bot) {
                return res.status(404).json({ success: false, error: 'Bot not found' });
            }
            res.json({ success: true, bot });
        } catch (error) {
            logger.error('Error getting bot:', error);
            res.status(500).json({ success: false, error: 'Failed to get bot' });
        }
    });

    /**
     * POST /api/bots - Create new bot
     */
    router.post('/bots', authMiddleware, async (req, res) => {
        try {
            const { name, token, clientId, prefix, prefixType, autoStart } = req.body;

            if (!name || !token) {
                return res.status(400).json({ 
                    success: false, 
                    error: 'Name and token are required' 
                });
            }

            let resolvedClientId = clientId;
            if (!resolvedClientId) {
                try {
                    const tokenRes = await fetch('https://discord.com/api/v10/oauth2/applications/@me', {
                        headers: { Authorization: `Bot ${token}` }
                    });
                    if (tokenRes.ok) {
                        const app = await tokenRes.json();
                        resolvedClientId = app.id;
                    }
                } catch (error) {
                    logger.warn('Could not derive clientId from token:', error.message);
                }
            }

            if (!resolvedClientId) {
                return res.status(400).json({
                    success: false,
                    error: 'clientId is required (or the bot token must be valid so it can be derived)'
                });
            }

            const botManager = req.app.get('botManager');
            const result = await botManager.createBot({
                name,
                token,
                clientId: resolvedClientId,
                prefix: prefix || '!',
                prefixType: prefixType || 'text',
                autoStart: autoStart || false,
                createdBy: req.user.id
            });

            res.json(result);
        } catch (error) {
            logger.error('Error creating bot:', error);
            res.status(500).json({ success: false, error: error.message });
        }
    });

    /**
     * PUT /api/bots/:id - Update bot
     */
    router.put('/bots/:id', authMiddleware, async (req, res) => {
        try {
            const access = requireBotAccess(req, req.params.id);
            if (access.error) return res.status(access.status).json({ success: false, error: access.error });
            const botManager = req.app.get('botManager');
            const result = await botManager.updateBot(req.params.id, req.body);
            // The dashboard replaces its cached bot with this response; without
            // the sanitized bot it would store undefined and crash the lists.
            if (result.success) {
                result.bot = botManager.getBot(req.params.id);
            }
            res.json(result);
        } catch (error) {
            logger.error('Error updating bot:', error);
            res.status(500).json({ success: false, error: error.message });
        }
    });

    /**
     * DELETE /api/bots/:id - Delete bot
     */
    router.delete('/bots/:id', authMiddleware, async (req, res) => {
        try {
            const access = requireBotAccess(req, req.params.id);
            if (access.error) return res.status(access.status).json({ success: false, error: access.error });
            const botManager = req.app.get('botManager');
            const result = await botManager.deleteBot(req.params.id);
            res.json(result);
        } catch (error) {
            logger.error('Error deleting bot:', error);
            res.status(500).json({ success: false, error: error.message });
        }
    });

    /**
     * POST /api/bots/:id/start - Start bot
     */
    router.post('/bots/:id/start', authMiddleware, async (req, res) => {
        try {
            const access = requireBotAccess(req, req.params.id);
            if (access.error) return res.status(access.status).json({ success: false, error: access.error });
            const botManager = req.app.get('botManager');
            const result = await botManager.startBot(req.params.id);
            res.json(result);
        } catch (error) {
            logger.error('Error starting bot:', error);
            res.status(500).json({ success: false, error: error.message });
        }
    });

    /**
     * POST /api/bots/:id/stop - Stop bot
     */
    router.post('/bots/:id/stop', authMiddleware, async (req, res) => {
        try {
            const access = requireBotAccess(req, req.params.id);
            if (access.error) return res.status(access.status).json({ success: false, error: access.error });
            const botManager = req.app.get('botManager');
            const result = await botManager.stopBot(req.params.id);
            res.json(result);
        } catch (error) {
            logger.error('Error stopping bot:', error);
            res.status(500).json({ success: false, error: error.message });
        }
    });

    /**
     * POST /api/bots/:id/restart - Restart bot
     */
    router.post('/bots/:id/restart', authMiddleware, async (req, res) => {
        try {
            const access = requireBotAccess(req, req.params.id);
            if (access.error) return res.status(access.status).json({ success: false, error: access.error });
            const botManager = req.app.get('botManager');
            const result = await botManager.restartBot(req.params.id);
            res.json(result);
        } catch (error) {
            logger.error('Error restarting bot:', error);
            res.status(500).json({ success: false, error: error.message });
        }
    });

    /**
     * GET /api/bots/:id/guilds - Get bot guilds
     */
    router.get('/bots/:id/guilds', authMiddleware, (req, res) => {
        try {
            const access = requireBotAccess(req, req.params.id);
            if (access.error) return res.status(access.status).json({ success: false, error: access.error });
            const botManager = req.app.get('botManager');
            const guilds = botManager.getBotGuilds(req.params.id);
            res.json({ success: true, guilds });
        } catch (error) {
            logger.error('Error getting guilds:', error);
            res.status(500).json({ success: false, error: error.message });
        }
    });

    /**
     * GET /api/bots/:id/guilds/:guildId/queue - Get queue for guild
     */
    router.get('/bots/:id/guilds/:guildId/queue', authMiddleware, (req, res) => {
        try {
            const access = requireBotAccess(req, req.params.id);
            if (access.error) return res.status(access.status).json({ success: false, error: access.error });
            const botManager = req.app.get('botManager');
            const queue = botManager.getQueue(req.params.id, req.params.guildId);
            res.json({ success: true, queue });
        } catch (error) {
            logger.error('Error getting queue:', error);
            res.status(500).json({ success: false, error: error.message });
        }
    });

    /**
     * GET /api/bots/:id/guilds/:guildId/presets - Get per-guild playback presets
     */
    router.get('/bots/:id/guilds/:guildId/presets', authMiddleware, (req, res) => {
        try {
            const access = requireBotAccess(req, req.params.id);
            if (access.error) return res.status(access.status).json({ success: false, error: access.error });

            const presets = guildOperations.getPresets(req.params.id, req.params.guildId);
            if (presets === null) {
                return res.status(404).json({ success: false, error: 'Guild not found' });
            }

            res.json({ success: true, presets });
        } catch (error) {
            logger.error('Error getting guild presets:', error);
            res.status(500).json({ success: false, error: error.message });
        }
    });

    /**
     * PUT /api/bots/:id/guilds/:guildId/presets - Save per-guild playback presets
     */
    router.put('/bots/:id/guilds/:guildId/presets', authMiddleware, (req, res) => {
        try {
            const access = requireBotAccess(req, req.params.id);
            if (access.error) return res.status(access.status).json({ success: false, error: access.error });

            let presets;
            try {
                presets = normalizePresets(req.body);
            } catch (error) {
                if (error instanceof PresetValidationError) {
                    return res.status(400).json({ success: false, error: error.message });
                }
                throw error;
            }

            const existing = guildOperations.getPresets(req.params.id, req.params.guildId);
            if (existing === null) {
                return res.status(404).json({ success: false, error: 'Guild not found' });
            }

            guildOperations.updatePresets(req.params.id, req.params.guildId, presets);

            const botManager = req.app.get('botManager');
            const appliedToActiveQueue = Boolean(
                botManager?.applyGuildPresets?.(req.params.id, req.params.guildId, presets)
            );

            res.json({ success: true, presets, appliedToActiveQueue });
        } catch (error) {
            logger.error('Error saving guild presets:', error);
            res.status(500).json({ success: false, error: error.message });
        }
    });

    /**
     * POST /api/bots/:id/guilds/:guildId/command - Execute command
     */
    router.post('/bots/:id/guilds/:guildId/command', authMiddleware, async (req, res) => {
        try {
            const access = requireBotAccess(req, req.params.id);
            if (access.error) return res.status(access.status).json({ success: false, error: access.error });
            const { command, args } = req.body;
            const botManager = req.app.get('botManager');
            const result = await botManager.executeCommand(
                req.params.id, 
                req.params.guildId, 
                command, 
                args
            );
            res.json(result);
        } catch (error) {
            logger.error('Error executing command:', error);
            res.status(500).json({ success: false, error: error.message });
        }
    });

    // ==================== Statistics Routes ====================

    /**
     * GET /api/stats - Get the caller's statistics
     *
     * Kept for older clients. The payload is scoped exactly like
     * /stats/overview: admins see every bot, other users only their own.
     */
    router.get('/stats', authMiddleware, (req, res) => {
        try {
            const stats = collectScopedStats(scopedBotList(req));
            res.json({ success: true, stats });
        } catch (error) {
            logger.error('Error getting stats:', error);
            res.status(500).json({ success: false, error: error.message });
        }
    });

    // Registered before /stats/:botId so the literal path is never a bot id.
    router.get('/stats/overview', authMiddleware, (req, res) => {
        try {
            const bots = scopedBotList(req);
            const botIds = bots.map((bot) => bot.id);
            const days = clampDays(req.query.days, 7);
            const totals = statisticsOperations.getTotalsForBots(botIds) || {};
            const guildIds = new Set((guildOperations.getGuildsForBots(botIds) || []).map((row) => row.guild_id));
            const dailyRows = statisticsOperations.getDailySeriesForBots(botIds, days) || [];
            const activeQueues = bots.reduce((sum, bot) => sum + (Number(bot.playingCount) || 0), 0);

            res.json({
                success: true,
                totalBots: bots.length,
                onlineBots: bots.filter((bot) => bot.status === 'online').length,
                totalGuilds: guildIds.size,
                totalTracksPlayed: Number(totals.total_songs) || 0,
                totalPlaytime: Number(totals.total_playtime) || 0,
                totalCommands: Number(totals.total_commands) || 0,
                activeQueues,
                days,
                daily: dailyRows.map((row) => ({
                    date: row.date, songs: Number(row.songs_played) || 0,
                    playtime: Number(row.total_playtime) || 0, commands: Number(row.commands_used) || 0
                }))
            });
        } catch (error) {
            logger.error('Error getting stats overview:', error);
            res.status(500).json({ success: false, error: error.message });
        }
    });

    // Recent command logs of the caller's bots, for the dashboard feed.
    router.get('/stats/recent-activity', authMiddleware, (req, res) => {
        try {
            const botIds = scopedBotList(req).map((bot) => bot.id);
            const activities = logOperations.getRecentForBots(botIds, 10).map((row) => {
                const guild = row.guild_name || row.guild_id;
                const time = new Date(`${String(row.executed_at).replace(' ', 'T')}Z`).toISOString();
                return { command: row.command, guild, message: `${row.command} in ${guild}`,
                    botId: row.bot_id, guildId: row.guild_id, time };
            });
            res.json({ success: true, activities });
        } catch (error) {
            logger.error('Error getting recent activity:', error);
            res.status(500).json({ success: false, error: error.message });
        }
    });

    /**
     * GET /api/stats/:botId - Get bot statistics
     */
    router.get('/stats/:botId', authMiddleware, (req, res) => {
        try {
            const access = requireBotAccess(req, req.params.botId);
            if (access.error) return res.status(access.status).json({ success: false, error: access.error });

            const startDate = req.query.startDate || new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
            const endDate = req.query.endDate || new Date().toISOString().split('T')[0];
            
            const stats = statisticsOperations.getByBot(req.params.botId, startDate, endDate);
            const total = statisticsOperations.getTotal(req.params.botId);
            
            res.json({
                success: true,
                stats,
                total
            });
        } catch (error) {
            logger.error('Error getting bot stats:', error);
            res.status(500).json({ success: false, error: error.message });
        }
    });

    // ==================== Playlist Routes ====================

    /**
     * GET /api/playlists - Get user playlists
     */
    router.get('/playlists', authMiddleware, (req, res) => {
        try {
            const playlists = playlistOperations.getByUser(req.user.id);
            res.json({ success: true, playlists });
        } catch (error) {
            logger.error('Error getting playlists:', error);
            res.status(500).json({ success: false, error: error.message });
        }
    });

    /**
     * GET /api/playlists/public - Get public playlists
     */
    router.get('/playlists/public', authMiddleware, (req, res) => {
        try {
            const playlists = playlistOperations.getPublic();
            res.json({ success: true, playlists });
        } catch (error) {
            logger.error('Error getting public playlists:', error);
            res.status(500).json({ success: false, error: error.message });
        }
    });

    /**
     * POST /api/playlists - Create playlist
     */
    router.post('/playlists', authMiddleware, (req, res) => {
        try {
            const { name, description, isPublic } = req.body;
            
            if (!name) {
                return res.status(400).json({ success: false, error: 'Name is required' });
            }

            const playlistId = playlistOperations.create({
                name,
                description,
                createdBy: req.user.id,
                isPublic: isPublic || false
            });

            res.json({ success: true, playlistId });
        } catch (error) {
            logger.error('Error creating playlist:', error);
            res.status(500).json({ success: false, error: error.message });
        }
    });

    /**
     * GET /api/playlists/:id - Get playlist with tracks
     */
    router.get('/playlists/:id', authMiddleware, (req, res) => {
        try {
            const playlist = playlistOperations.getById(req.params.id);
            if (!playlist) {
                return res.status(404).json({ success: false, error: 'Playlist not found' });
            }
            if (!playlist.is_public && Number(playlist.created_by) !== Number(req.user.id) && !isAdmin(req.user)) {
                return res.status(403).json({ success: false, error: 'Forbidden' });
            }

            const tracks = playlistOperations.getTracks(req.params.id);
            res.json({ success: true, playlist, tracks });
        } catch (error) {
            logger.error('Error getting playlist:', error);
            res.status(500).json({ success: false, error: error.message });
        }
    });

    /**
     * POST /api/playlists/:id/tracks - Add track to playlist
     */
    router.post('/playlists/:id/tracks', authMiddleware, (req, res) => {
        try {
            const playlist = playlistOperations.getById(req.params.id);
            if (!playlist) return res.status(404).json({ success: false, error: 'Playlist not found' });
            if (Number(playlist.created_by) !== Number(req.user.id) && !isAdmin(req.user)) {
                return res.status(403).json({ success: false, error: 'Forbidden' });
            }
            const { title, url, duration, thumbnail, author } = req.body;
            
            if (!title || !url) {
                return res.status(400).json({ success: false, error: 'Title and URL are required' });
            }

            playlistOperations.addTrack(req.params.id, { title, url, duration, thumbnail, author });
            res.json({ success: true, message: 'Track added' });
        } catch (error) {
            logger.error('Error adding track:', error);
            res.status(500).json({ success: false, error: error.message });
        }
    });

    /**
     * DELETE /api/playlists/:id/tracks/:trackId - Remove track from playlist
     */
    router.delete('/playlists/:id/tracks/:trackId', authMiddleware, (req, res) => {
        try {
            const playlist = playlistOperations.getById(req.params.id);
            if (!playlist) return res.status(404).json({ success: false, error: 'Playlist not found' });
            if (Number(playlist.created_by) !== Number(req.user.id) && !isAdmin(req.user)) {
                return res.status(403).json({ success: false, error: 'Forbidden' });
            }
            const result = playlistOperations.removeTrack(req.params.trackId, req.params.id);
            if (!result || result.changes === 0) {
                return res.status(404).json({ success: false, error: 'Track not found' });
            }
            res.json({ success: true, message: 'Track removed' });
        } catch (error) {
            logger.error('Error removing track:', error);
            res.status(500).json({ success: false, error: error.message });
        }
    });

    /**
     * DELETE /api/playlists/:id - Delete playlist
     */
    router.delete('/playlists/:id', authMiddleware, (req, res) => {
        try {
            const playlist = playlistOperations.getById(req.params.id);
            if (!playlist) return res.status(404).json({ success: false, error: 'Playlist not found' });
            if (Number(playlist.created_by) !== Number(req.user.id) && !isAdmin(req.user)) {
                return res.status(403).json({ success: false, error: 'Forbidden' });
            }
            playlistOperations.delete(req.params.id);
            res.json({ success: true, message: 'Playlist deleted' });
        } catch (error) {
            logger.error('Error deleting playlist:', error);
            res.status(500).json({ success: false, error: error.message });
        }
    });

    // ==================== Health & Status ====================

    /**
     * GET /api/health - Health check
     * Probes the database so orchestrators restart a wedged panel.
     */
    router.get('/health', (req, res) => {
        const db = req.app.get('db');
        let databaseOk = false;

        try {
            databaseOk = Boolean(db && typeof db.prepare === 'function' && db.prepare('SELECT 1').get());
        } catch (error) {
            logger.error('Health check database probe failed:', error);
        }

        res.set('Cache-Control', 'no-store');

        if (!databaseOk) {
            return res.status(503).json({
                success: false,
                status: 'unhealthy'
            });
        }

        res.json({
            success: true,
            status: 'healthy'
        });
    });

    /**
     * GET /api/status - Public read-only status
     * Only allowlisted, non-sensitive fields leave the process.
     */
    router.get('/status', async (req, res) => {
        const botManager = req.app.get('botManager');
        const checkYtDlp = req.app.get('ytDlpHealth') || checkYtDlpHealth;

        try {
            const global = botManager?.getGlobalStats?.() || {};
            const bots = (botManager?.getAllBots?.() || []).map((bot) => ({
                id: bot.id,
                name: bot.name,
                status: bot.status === 'online' ? 'online' : 'offline',
                guildCount: Number(bot.guildCount) || 0,
                playingCount: Number(bot.playingCount) || 0,
                totalQueuedSongs: Number(bot.totalQueuedSongs) || 0,
                uptime: Number(bot.uptime) || 0
            }));

            let ytDlp;
            try {
                const health = await checkYtDlp();
                ytDlp = {
                    available: Boolean(health?.available),
                    version: health?.version || null,
                    error: health?.error || null,
                    checkedAt: health?.checkedAt || null
                };
            } catch (error) {
                logger.error('yt-dlp health check failed:', error);
                ytDlp = {
                    available: false,
                    version: null,
                    error: 'yt-dlp health check failed',
                    checkedAt: null
                };
            }

            res.set('Cache-Control', 'no-store');
            res.json({
                success: true,
                status: 'ok',
                version: require('../../package.json').version,
                uptimeSeconds: Math.floor(process.uptime()),
                timestamp: new Date().toISOString(),
                runningBots: Number(global.runningBots) || 0,
                totalBots: Number(global.totalBots) || bots.length,
                totalGuilds: Number(global.totalGuilds) || 0,
                totalPlaying: Number(global.totalPlaying) || 0,
                totalQueued: Number(global.totalQueued) || 0,
                totalUsers: Number(global.totalUsers) || 0,
                ytDlp,
                bots
            });
        } catch (error) {
            logger.error('Status endpoint failed:', error);
            res.set('Cache-Control', 'no-store');
            res.status(503).json({
                success: false,
                status: 'unavailable'
            });
        }
    });

    // Mount router
    app.use('/api', router);

    logger.info('API routes initialized');
}

module.exports = { setupRoutes };
