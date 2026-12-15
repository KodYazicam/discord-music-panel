/**
 * MusicQueue - Manages the music queue for a single guild
 * Handles track searching, queueing, and playback state
 */

const { createAudioResource, StreamType } = require('@discordjs/voice');
const { EmbedBuilder } = require('discord.js');
const ytdlp = require('./ytdlp');

class MusicQueue {
    constructor(guildId, config, io, logger) {
        this.guildId = guildId;
        this.config = config;
        this.io = io;
        this.logger = logger;

        // Queue state
        this.tracks = [];
        this.currentTrack = null;
        this.currentIndex = -1;
        
        // Playback state
        this.isPlaying = false;
        this.isPaused = false;
        // 0 is a valid volume (mute); only null/undefined may use the default.
        this.volume = config.volume ?? 100;
        this.maxQueueSize = config.maxQueueSize ?? 500;
        this.announceSongs = config.announceSongs;
        this.stayInChannel = config.stayInChannel;
        
        // Loop modes
        this.loop = false; // Loop current track
        this.loopQueue = false; // Loop entire queue
        
        // Timing
        this.startTime = null;
        this.pauseTime = null;
        
        // Resource reference for volume control
        this.currentResource = null;
        this.currentProcess = null;

        // Seconds to skip into the current track on the next playback start.
        // seek() sets it, startPlayback() consumes it once.
        this.seekPosition = 0;

        // Bumped whenever the queue is cleared; a pending startPlayback()
        // compares it after loading a resource so it cannot resurrect a
        // stopped queue.
        this.playbackGeneration = 0;
    }

    /**
     * Search for tracks
     * @param {string} query - Search query or URL
     * @param {string} engine - Search engine (youtube, soundcloud, spotify)
     * @returns {Array} Array of track objects
     */
    async search(query) {
        try {
            const limit = /^https?:\/\//i.test(query) ? this.maxQueueSize || 50 : 1;
            return await ytdlp.resolveQuery(query, limit);
        } catch (error) {
            this.logger.error('Search error:', error);
            throw error;
        }
    }

    /**
     * Handle URL (YouTube, Spotify, SoundCloud)
     */
    formatDuration(seconds) {
        const hours = Math.floor(seconds / 3600);
        const minutes = Math.floor((seconds % 3600) / 60);
        const secs = seconds % 60;
        
        if (hours > 0) {
            return `${hours}:${minutes.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
        }
        return `${minutes}:${secs.toString().padStart(2, '0')}`;
    }

    /**
     * Create audio resource from track
     * @param {object} track
     * @param {number} startSeconds - skip into the track (used by seek)
     */
    async createResource(track, startSeconds = 0) {
        try {
            if (this.currentProcess && !this.currentProcess.killed) {
                this.currentProcess.kill('SIGKILL');
            }
            const child = ytdlp.stream(track.url, startSeconds);
            this.currentProcess = child;
            const resource = createAudioResource(child.stdout, {
                inputType: StreamType.Arbitrary,
                inlineVolume: true
            });
            resource.volume?.setVolume(this.volume / 100);
            this.currentResource = resource;
            return resource;
        } catch (error) {
            this.logger.error('Error creating audio resource:', error);
            throw error;
        }
    }

    /**
     * Add track to queue
     */
    addTrack(track, position = -1) {
        if (this.tracks.length >= this.maxQueueSize) {
            throw new Error(`Queue is full (max ${this.maxQueueSize} tracks)`);
        }
        
        if (position >= 0 && position < this.tracks.length) {
            this.tracks.splice(position, 0, track);
        } else {
            this.tracks.push(track);
        }
        
        // Emit update
        const payload = {
            botId: this.config.id,
            guildId: this.guildId,
            track,
            position: position >= 0 ? position : this.tracks.length - 1
        };
        this.io?.to(`guild:${this.config.id}:${this.guildId}`).emit('queue:trackAdded', payload);
        this.io?.to(`guild:${this.config.id}:${this.guildId}`).emit('music:queueUpdate', payload);
    }

    /**
     * Remove track from queue
     */
    removeTrack(index) {
        if (index < 0 || index >= this.tracks.length) {
            return null;
        }
        
        const [removed] = this.tracks.splice(index, 1);
        
        // Adjust current index if needed
        if (index < this.currentIndex) {
            this.currentIndex--;
        }
        
        return removed;
    }

    /**
     * Get current track
     */
    getCurrentTrack() {
        if (this.currentIndex === -1 && this.tracks.length > 0) {
            this.currentIndex = 0;
            this.currentTrack = this.tracks[0];
        }
        return this.currentTrack;
    }

    /**
     * Advance to next track.
     * @param {boolean} force - advance even when single-track loop is on
     *   (used by a manual skip; the loop setting itself is preserved)
     */
    nextTrack(force = false) {
        // Remove current track from queue if not looping
        if ((force || !this.loop) && this.tracks.length > 0) {
            this.tracks.shift();
        }
        
        if (this.tracks.length > 0) {
            this.currentTrack = this.tracks[0];
            this.currentIndex = 0;
        } else {
            this.currentTrack = null;
            this.currentIndex = -1;
        }
        
        return this.currentTrack;
    }

    /**
     * Go to previous track
     */
    previousTrack() {
        // This would require keeping history, simplified version
        return this.currentTrack;
    }

    /**
     * Jump to specific track in queue
     */
    jumpTo(index) {
        if (index < 0 || index >= this.tracks.length) {
            return false;
        }
        
        // Remove all tracks before the target
        this.tracks.splice(0, index);
        this.currentTrack = this.tracks[0];
        this.currentIndex = 0;
        
        return true;
    }

    /**
     * True when the head of `tracks` is the track currently being played.
     * nextTrack() always shifts that head, so it must not be reordered.
     */
    isCurrentTrackAtHead() {
        return this.currentTrack !== null && this.tracks[0] === this.currentTrack;
    }

    /**
     * Move track from one position to another
     */
    moveTrack(from, to) {
        if (from < 0 || from >= this.tracks.length || to < 0 || to >= this.tracks.length) {
            return false;
        }

        // Moving the playing track, or inserting an unplayed track ahead of
        // it, would make nextTrack() skip a track and replay the current one.
        if (this.isCurrentTrackAtHead() && (from === 0 || to === 0)) {
            return false;
        }
        
        const [track] = this.tracks.splice(from, 1);
        this.tracks.splice(to, 0, track);
        
        return true;
    }

    /**
     * Shuffle the queue
     */
    shuffle() {
        // The head of `tracks` is the playing track (see getCurrentTrack() and
        // nextTrack()). Keep it in place so a natural track end does not shift
        // an unplayed track and replay the current one later.
        const playingIndex = this.currentTrack ? this.tracks.indexOf(this.currentTrack) : -1;
        const pool = playingIndex >= 0
            ? this.tracks.filter((_, index) => index !== playingIndex)
            : this.tracks.slice();

        // Fisher-Yates shuffle
        for (let i = pool.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [pool[i], pool[j]] = [pool[j], pool[i]];
        }

        if (playingIndex >= 0) {
            this.tracks = [this.currentTrack, ...pool];
            this.currentIndex = 0;
        } else {
            this.tracks = pool;
        }
    }

    /**
     * Clear the queue
     */
    clear() {
        this.playbackGeneration++;
        this.tracks = [];
        this.currentTrack = null;
        this.currentIndex = -1;
        this.isPlaying = false;
        this.isPaused = false;
        this.startTime = null;
        this.pauseTime = null;
        this.seekPosition = 0;
    }

    /**
     * Set volume
     */
    setVolume(volume) {
        this.volume = Math.max(0, Math.min(200, volume));
        
        if (this.currentResource?.volume) {
            this.currentResource.volume.setVolume(this.volume / 100);
        }
    }

    /**
     * Get current playback position in seconds
     */
    getPosition() {
        if (!this.startTime || !this.isPlaying) {
            return 0;
        }
        
        if (this.isPaused && this.pauseTime) {
            return Math.floor((this.pauseTime - this.startTime) / 1000);
        }
        
        return Math.floor((Date.now() - this.startTime) / 1000);
    }

    /**
     * Create now playing embed
     */
    createNowPlayingEmbed(track) {
        const embed = new EmbedBuilder()
            .setColor(0x5865F2)
            .setTitle('🎵 Now Playing')
            .setDescription(`[${track.title}](${track.url})`)
            .addFields(
                { name: 'Duration', value: track.durationFormatted || 'Unknown', inline: true },
                { name: 'Artist', value: track.author || 'Unknown', inline: true },
                { name: 'Source', value: track.source === 'youtube' ? '🔴 YouTube' : '🟠 SoundCloud', inline: true }
            )
            .setTimestamp();
        
        if (track.thumbnail) {
            embed.setThumbnail(track.thumbnail);
        }
        
        // Add queue info
        if (this.tracks.length > 1) {
            embed.setFooter({ text: `${this.tracks.length - 1} tracks in queue` });
        }
        
        return embed;
    }

    /**
     * Create queue embed
     */
    createQueueEmbed(page = 1, pageSize = 10) {
        const start = (page - 1) * pageSize;
        const end = Math.min(start + pageSize, this.tracks.length);
        const totalPages = Math.ceil(this.tracks.length / pageSize);
        
        const embed = new EmbedBuilder()
            .setColor(0x5865F2)
            .setTitle('📋 Music Queue')
            .setTimestamp();
        
        // Current track
        if (this.currentTrack) {
            embed.addFields({
                name: '🎵 Now Playing',
                value: `[${this.currentTrack.title}](${this.currentTrack.url}) - ${this.currentTrack.durationFormatted}`
            });
        }
        
        // Queue
        if (this.tracks.length > 0) {
            const queueList = this.formatQueuePage(this.tracks.slice(start, end), start);
            
            embed.addFields({
                name: `Queue (${this.tracks.length} tracks)`,
                value: queueList || 'No tracks in queue'
            });
        } else {
            embed.setDescription('The queue is empty');
        }
        
        // Footer with page info
        if (totalPages > 1) {
            embed.setFooter({ text: `Page ${page}/${totalPages} • Total: ${this.tracks.length} tracks` });
        }
        
        // Loop status
        let loopStatus = '';
        if (this.loop) loopStatus = '🔂 Looping Track';
        else if (this.loopQueue) loopStatus = '🔁 Looping Queue';
        
        if (loopStatus) {
            embed.addFields({ name: 'Loop', value: loopStatus, inline: true });
        }
        
        embed.addFields({ name: 'Volume', value: `${this.volume}%`, inline: true });
        
        return embed;
    }

    /**
     * Render a queue page inside Discord's 1024-character embed field limit.
     * Long pages keep whole entries and end with a visible "more tracks" marker.
     */
    formatQueuePage(tracks, startIndex, limit = 1024) {
        const lines = [];
        let length = 0;

        for (let index = 0; index < tracks.length; index += 1) {
            const line = this.formatQueueEntry(tracks[index], startIndex + index + 1, limit);
            const separator = lines.length > 0 ? 1 : 0;

            if (length + separator + line.length <= limit) {
                lines.push(line);
                length += separator + line.length;
                continue;
            }

            const remaining = tracks.length - index;
            const markerBudget = limit - length - separator;
            if (markerBudget > 8) {
                const marker = `…and ${remaining} more track${remaining === 1 ? '' : 's'} on this page`;
                lines.push(this.truncate(marker, markerBudget));
            }
            break;
        }

        return lines.join('\n');
    }

    /**
     * Render one queue entry, keeping the link when the title has to shrink.
     */
    formatQueueEntry(track, position, limit) {
        const prefix = `**${position}.** `;
        const duration = track.durationFormatted || 'Unknown';
        const suffix = ` - ${duration}`;
        const url = track.url || '';
        const title = String(track.title || 'Unknown');
        const overhead = prefix.length + suffix.length + 4; // []() around the link
        const titleBudget = limit - overhead - url.length;
        const line = titleBudget > 0
            ? `${prefix}[${this.truncate(title, titleBudget)}](${url})${suffix}`
            : '';

        if (line && line.length <= limit) {
            return line;
        }

        // A single oversized URL cannot keep its link; fall back to plain text.
        return this.truncate(`${prefix}${title}${suffix}`, limit);
    }

    truncate(value, max) {
        if (max <= 0) return '';
        if (value.length <= max) return value;
        if (max === 1) return '…';
        return `${value.slice(0, max - 1).trimEnd()}…`;
    }

    /**
     * Get total queue duration
     */
    getTotalDuration() {
        return this.tracks.reduce((total, track) => total + (track.duration || 0), 0);
    }

    /**
     * Get total queue duration formatted
     */
    getTotalDurationFormatted() {
        return this.formatDuration(this.getTotalDuration());
    }
}

module.exports = { MusicQueue };
