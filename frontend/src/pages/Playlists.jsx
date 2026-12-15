import { useEffect, useState } from 'react'
import {
  ListMusic,
  Plus,
  Search,
  MoreVertical,
  Play,
  Trash2,
  Music,
  Clock,
  X,
  Globe,
  Lock
} from 'lucide-react'
import { useBotStore } from '../stores/botStore'
import { useMusicStore } from '../stores/musicStore'
import {
  listPlaylists,
  createPlaylist,
  deletePlaylist,
  getPlaylist
} from '../utils/api'

function formatTotalDuration(seconds) {
  const total = Math.floor(Number(seconds) || 0)
  if (total <= 0) return '0m'
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  return hours > 0
    ? `${hours}h ${minutes.toString().padStart(2, '0')}m`
    : `${minutes}m`
}

function normalizePlaylist(playlist, tracks = []) {
  return {
    ...playlist,
    isPublic: Boolean(playlist.is_public),
    trackCount: tracks.length,
    totalDuration: formatTotalDuration(
      tracks.reduce((total, track) => total + (Number(track.duration) || 0), 0)
    )
  }
}

function Playlists() {
  const [playlists, setPlaylists] = useState([])
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [searchTerm, setSearchTerm] = useState('')
  const [showCreateModal, setShowCreateModal] = useState(false)
  const [showDeleteModal, setShowDeleteModal] = useState(null)
  const [activeMenu, setActiveMenu] = useState(null)
  const [newPlaylist, setNewPlaylist] = useState({
    name: '',
    description: '',
    isPublic: false
  })
  const [isSaving, setIsSaving] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)

  // Play target: a playlist is queued on the bot/server picked in the modal.
  const [playTarget, setPlayTarget] = useState(null)
  const [playBotId, setPlayBotId] = useState('')
  const [playGuilds, setPlayGuilds] = useState([])
  const [playGuildId, setPlayGuildId] = useState('')
  const [isEnqueueing, setIsEnqueueing] = useState(false)

  const { bots, fetchBots, fetchBotGuilds } = useBotStore()
  const { addToQueue } = useMusicStore()

  const loadPlaylists = async () => {
    setIsLoading(true)
    setError('')
    try {
      const rows = await listPlaylists()
      const detailed = await Promise.all(
        rows.map(async (playlist) => {
          try {
            const { tracks } = await getPlaylist(playlist.id)
            return normalizePlaylist(playlist, tracks || [])
          } catch {
            return normalizePlaylist(playlist)
          }
        })
      )
      setPlaylists(detailed)
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to load playlists')
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    loadPlaylists()
  }, [])

  useEffect(() => {
    fetchBots()
  }, [fetchBots])

  useEffect(() => {
    if (!playTarget || !playBotId) {
      setPlayGuilds([])
      setPlayGuildId('')
      return
    }

    let cancelled = false
    setPlayGuilds([])
    setPlayGuildId('')

    fetchBotGuilds(playBotId).then((result) => {
      if (cancelled) return
      const guilds = result.success && Array.isArray(result.guilds) ? result.guilds : []
      setPlayGuilds(guilds)
      const preferred = playTarget.guild_id
        ? guilds.find((guild) => String(guild.id) === String(playTarget.guild_id))
        : null
      setPlayGuildId(preferred ? String(preferred.id) : (guilds[0] ? String(guilds[0].id) : ''))
    })

    return () => {
      cancelled = true
    }
  }, [playTarget, playBotId, fetchBotGuilds])

  const filteredPlaylists = playlists.filter((playlist) =>
    (playlist.name || '').toLowerCase().includes(searchTerm.toLowerCase())
  )

  const handleCreatePlaylist = async (e) => {
    e.preventDefault()
    if (!newPlaylist.name.trim() || isSaving) return

    setIsSaving(true)
    setError('')
    try {
      await createPlaylist({
        name: newPlaylist.name.trim(),
        description: newPlaylist.description.trim(),
        isPublic: newPlaylist.isPublic
      })
      setShowCreateModal(false)
      setNewPlaylist({ name: '', description: '', isPublic: false })
      await loadPlaylists()
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to create playlist')
    } finally {
      setIsSaving(false)
    }
  }

  const handleDeletePlaylist = async (id) => {
    if (isDeleting) return

    setIsDeleting(true)
    setError('')
    try {
      await deletePlaylist(id)
      setPlaylists((current) => current.filter((playlist) => playlist.id !== id))
      setShowDeleteModal(null)
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to delete playlist')
    } finally {
      setIsDeleting(false)
    }
  }

  const openPlayModal = (playlist) => {
    setActiveMenu(null)
    setNotice('')
    setPlayTarget(playlist)

    const knownBot = playlist.bot_id
      ? bots.find((bot) => String(bot.id) === String(playlist.bot_id))
      : null
    const fallbackBot = bots.find((bot) => bot.status === 'online') || bots[0]
    const targetBot = knownBot || fallbackBot
    setPlayBotId(targetBot ? String(targetBot.id) : '')
  }

  const handlePlayPlaylist = async () => {
    if (!playTarget || !playBotId || !playGuildId || isEnqueueing) return

    setIsEnqueueing(true)
    setError('')
    setNotice('')
    try {
      const { tracks } = await getPlaylist(playTarget.id)
      if (!tracks || tracks.length === 0) {
        setError('This playlist has no tracks yet')
        return
      }

      for (const track of tracks) {
        const result = await addToQueue(playBotId, playGuildId, track.url)
        if (!result.success) {
          throw new Error(result.error || `Could not queue "${track.title}"`)
        }
      }

      setNotice(`Added ${tracks.length} track${tracks.length === 1 ? '' : 's'} to the queue`)
      setPlayTarget(null)
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'Failed to play playlist')
    } finally {
      setIsEnqueueing(false)
    }
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">Playlists</h1>
          <p className="text-discord-muted">Create and manage your playlists</p>
        </div>
        <button
          onClick={() => setShowCreateModal(true)}
          className="btn btn-primary flex items-center gap-2"
        >
          <Plus className="w-5 h-5" />
          Create Playlist
        </button>
      </div>

      {error && (
        <div className="p-3 bg-discord-red/10 border border-discord-red/30 rounded-md text-discord-red text-sm">
          {error}
        </div>
      )}

      {notice && (
        <div className="p-3 bg-discord-green/10 border border-discord-green/30 rounded-md text-discord-green text-sm">
          {notice}
        </div>
      )}

      {/* Search */}
      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-discord-muted" />
        <input
          type="text"
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          placeholder="Search playlists..."
          className="input pl-10"
        />
      </div>

      {/* Playlist List */}
      {isLoading ? (
        <div className="flex items-center justify-center h-64">
          <div className="animate-spin rounded-full h-12 w-12 border-4 border-discord-primary border-t-transparent"></div>
        </div>
      ) : error && playlists.length === 0 ? (
        <div className="card text-center py-12">
          <ListMusic className="w-16 h-16 text-discord-muted mx-auto mb-4" />
          <h3 className="text-lg font-medium text-white mb-2">Could not load playlists</h3>
          <p className="text-discord-muted mb-4">Check your connection and try again</p>
          <button onClick={loadPlaylists} className="btn btn-primary">
            Try Again
          </button>
        </div>
      ) : filteredPlaylists.length === 0 ? (
        <div className="card text-center py-12">
          <ListMusic className="w-16 h-16 text-discord-muted mx-auto mb-4" />
          <h3 className="text-lg font-medium text-white mb-2">
            {searchTerm ? 'No playlists found' : 'No playlists yet'}
          </h3>
          <p className="text-discord-muted mb-4">
            {searchTerm ? 'Try a different search' : 'Create your first playlist'}
          </p>
          {!searchTerm && (
            <button
              onClick={() => setShowCreateModal(true)}
              className="btn btn-primary"
            >
              Create Playlist
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredPlaylists.map((playlist) => (
            <div key={playlist.id} className="card relative group">
              {/* Menu Button */}
              <div className="absolute top-4 right-4">
                <button
                  onClick={() => setActiveMenu(activeMenu === playlist.id ? null : playlist.id)}
                  className="p-1 rounded hover:bg-discord-lightest text-discord-muted hover:text-white opacity-0 group-hover:opacity-100 transition-opacity"
                >
                  <MoreVertical className="w-5 h-5" />
                </button>

                {activeMenu === playlist.id && (
                  <>
                    <div
                      className="fixed inset-0 z-10"
                      onClick={() => setActiveMenu(null)}
                    />
                    <div className="absolute right-0 mt-1 w-48 bg-discord-darker rounded-md shadow-lg z-20 py-1">
                      <button
                        onClick={() => openPlayModal(playlist)}
                        className="w-full flex items-center gap-2 px-4 py-2 text-sm text-discord-text hover:bg-discord-lightest"
                      >
                        <Play className="w-4 h-4" />
                        Play
                      </button>
                      <button
                        onClick={() => {
                          setShowDeleteModal(playlist.id)
                          setActiveMenu(null)
                        }}
                        className="w-full flex items-center gap-2 px-4 py-2 text-sm text-discord-red hover:bg-discord-lightest"
                      >
                        <Trash2 className="w-4 h-4" />
                        Delete
                      </button>
                    </div>
                  </>
                )}
              </div>

              {/* Playlist Info */}
              <div className="flex items-start gap-4 mb-4">
                <div className="w-16 h-16 rounded-lg bg-discord-primary/20 flex items-center justify-center">
                  <ListMusic className="w-8 h-8 text-discord-primary" />
                </div>
                <div className="flex-1 min-w-0">
                  <h3 className="font-semibold text-white truncate">{playlist.name}</h3>
                  <p className="text-sm text-discord-muted truncate">{playlist.description}</p>
                  <div className="flex items-center gap-2 mt-1">
                    {playlist.isPublic ? (
                      <Globe className="w-3 h-3 text-discord-green" />
                    ) : (
                      <Lock className="w-3 h-3 text-discord-muted" />
                    )}
                    <span className="text-xs text-discord-muted">
                      {playlist.isPublic ? 'Public' : 'Private'}
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between text-sm text-discord-muted">
                <div className="flex items-center gap-1">
                  <Music className="w-4 h-4" />
                  <span>{playlist.trackCount} tracks</span>
                </div>
                <div className="flex items-center gap-1">
                  <Clock className="w-4 h-4" />
                  <span>{playlist.totalDuration}</span>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Create Playlist Modal */}
      {showCreateModal && (
        <div className="modal-overlay" onClick={() => setShowCreateModal(false)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-xl font-bold text-white">Create Playlist</h2>
              <button
                onClick={() => setShowCreateModal(false)}
                className="text-discord-muted hover:text-white"
              >
                <X className="w-6 h-6" />
              </button>
            </div>

            <form onSubmit={handleCreatePlaylist} className="space-y-4">
              <div>
                <label className="label">Playlist Name</label>
                <input
                  type="text"
                  value={newPlaylist.name}
                  onChange={(e) => setNewPlaylist({ ...newPlaylist, name: e.target.value })}
                  className="input"
                  placeholder="My Playlist"
                  required
                />
              </div>

              <div>
                <label className="label">Description</label>
                <textarea
                  value={newPlaylist.description}
                  onChange={(e) => setNewPlaylist({ ...newPlaylist, description: e.target.value })}
                  className="input resize-none"
                  rows={3}
                  placeholder="Describe your playlist..."
                />
              </div>

              <label className="flex items-center gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={newPlaylist.isPublic}
                  onChange={(e) => setNewPlaylist({ ...newPlaylist, isPublic: e.target.checked })}
                  className="w-4 h-4 rounded border-discord-lightest"
                />
                <div>
                  <span className="text-discord-text">Public Playlist</span>
                  <p className="text-xs text-discord-muted">Other users can see and use this playlist</p>
                </div>
              </label>

              <div className="flex gap-3 pt-4">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="btn btn-secondary flex-1"
                >
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary flex-1" disabled={isSaving}>
                  {isSaving ? 'Creating...' : 'Create'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Play Playlist Modal */}
      {playTarget && (
        <div className="modal-overlay" onClick={() => !isEnqueueing && setPlayTarget(null)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-xl font-bold text-white">Play Playlist</h2>
              <button
                onClick={() => setPlayTarget(null)}
                disabled={isEnqueueing}
                className="text-discord-muted hover:text-white"
              >
                <X className="w-6 h-6" />
              </button>
            </div>

            <p className="text-discord-muted mb-4">
              Queue <span className="text-discord-text">{playTarget.name}</span> on a bot and server.
            </p>

            {bots.length === 0 ? (
              <p className="text-discord-muted">No bots available. Add a bot first.</p>
            ) : (
              <div className="space-y-4">
                <div>
                  <label className="label">Bot</label>
                  <select
                    value={playBotId}
                    onChange={(e) => setPlayBotId(e.target.value)}
                    className="input"
                    disabled={isEnqueueing}
                  >
                    {bots.map((bot) => (
                      <option key={bot.id} value={bot.id}>{bot.name}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="label">Server</label>
                  <select
                    value={playGuildId}
                    onChange={(e) => setPlayGuildId(e.target.value)}
                    className="input"
                    disabled={isEnqueueing || playGuilds.length === 0}
                  >
                    {playGuilds.length === 0 ? (
                      <option value="">No servers available</option>
                    ) : (
                      playGuilds.map((guild) => (
                        <option key={guild.id} value={guild.id}>{guild.name}</option>
                      ))
                    )}
                  </select>
                </div>

                <div className="flex gap-3 pt-4">
                  <button
                    onClick={() => setPlayTarget(null)}
                    disabled={isEnqueueing}
                    className="btn btn-secondary flex-1"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={handlePlayPlaylist}
                    disabled={!playGuildId || isEnqueueing}
                    className="btn btn-primary flex-1"
                  >
                    {isEnqueueing ? 'Adding...' : 'Play'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {showDeleteModal && (
        <div className="modal-overlay" onClick={() => setShowDeleteModal(null)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <h2 className="text-xl font-bold text-white mb-2">Delete Playlist</h2>
            <p className="text-discord-muted mb-6">
              Are you sure you want to delete this playlist? This action cannot be undone.
            </p>
            <div className="flex gap-3">
              <button
                onClick={() => setShowDeleteModal(null)}
                className="btn btn-secondary flex-1"
              >
                Cancel
              </button>
              <button
                onClick={() => handleDeletePlaylist(showDeleteModal)}
                className="btn btn-danger flex-1"
                disabled={isDeleting}
              >
                {isDeleting ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default Playlists
