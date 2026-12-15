import { io } from 'socket.io-client'
import { useAuthStore } from '../stores/authStore'
import { useBotStore } from '../stores/botStore'
import { useMusicStore } from '../stores/musicStore'

let socket = null

// Guild music rooms the app currently wants to receive updates from, with a
// reference count per room so navigating between two music pages does not
// leave the room when the first page unmounts.
const musicRooms = new Map()

export const initSocket = () => {
  if (socket) return socket

  const token = useAuthStore.getState().token

  socket = io('/', {
    auth: {
      token
    },
    transports: ['websocket', 'polling']
  })

  // Connection events
  socket.on('connect', () => {
    console.log('Socket connected:', socket.id)
    // Server-side rooms are bound to the connection: re-join after a reconnect.
    for (const { botId, guildId } of musicRooms.values()) {
      socket.emit('join:music', { botId, guildId })
    }
  })

  socket.on('disconnect', (reason) => {
    console.log('Socket disconnected:', reason)
  })

  socket.on('connect_error', (error) => {
    console.error('Socket connection error:', error.message)
  })

  // Bot events
  socket.on('bot:status', (data) => {
    const { botId, status } = data
    useBotStore.getState().updateBotStatus(botId, status)
  })

  socket.on('bot:error', (data) => {
    console.error('Bot error:', data)
  })

  // Music events
  socket.on('music:trackStart', (data) => {
    const { botId, guildId, track } = data
    useMusicStore.getState().updateTrackStatus(botId, guildId, {
      track,
      isPlaying: true,
      position: 0
    })
  })

  socket.on('music:trackEnd', (data) => {
    const { botId, guildId } = data
    useMusicStore.getState().fetchQueue(botId, guildId)
  })

  socket.on('music:queueUpdate', (data) => {
    const { botId, guildId, queue } = data
    useMusicStore.getState().updateQueue(botId, guildId, queue)
  })

  socket.on('music:pause', (data) => {
    const { botId, guildId } = data
    const queue = useMusicStore.getState().getQueue(botId, guildId)
    useMusicStore.getState().updateQueue(botId, guildId, {
      ...queue,
      isPlaying: false
    })
  })

  socket.on('music:resume', (data) => {
    const { botId, guildId } = data
    const queue = useMusicStore.getState().getQueue(botId, guildId)
    useMusicStore.getState().updateQueue(botId, guildId, {
      ...queue,
      isPlaying: true
    })
  })

  socket.on('music:volumeChange', (data) => {
    const { botId, guildId, volume } = data
    const queue = useMusicStore.getState().getQueue(botId, guildId)
    useMusicStore.getState().updateQueue(botId, guildId, {
      ...queue,
      volume
    })
  })

  socket.on('music:stop', (data) => {
    const { botId, guildId } = data
    useMusicStore.getState().updateQueue(botId, guildId, {
      tracks: [],
      current: null,
      isPlaying: false,
      volume: 100,
      loopMode: 'off'
    })
  })

  return socket
}

export const getSocket = () => socket

export const disconnectSocket = () => {
  if (socket) {
    socket.disconnect()
    socket = null
  }
}

// Join a music room for real-time updates
export const joinMusicRoom = (botId, guildId) => {
  if (!botId || !guildId) return
  const key = `${botId}:${guildId}`
  const existing = musicRooms.get(key)
  if (existing) {
    existing.count += 1
    return
  }

  musicRooms.set(key, { botId, guildId, count: 1 })
  // Pages mount before the dashboard layout runs initSocket(), so make sure
  // the socket exists before emitting.
  const active = socket || initSocket()
  active.emit('join:music', { botId, guildId })
}

// Leave a music room
export const leaveMusicRoom = (botId, guildId) => {
  const key = `${botId}:${guildId}`
  const existing = musicRooms.get(key)
  if (!existing) return

  existing.count -= 1
  if (existing.count > 0) return

  musicRooms.delete(key)
  if (socket) {
    socket.emit('leave:music', { botId, guildId })
  }
}

// Join bot status updates room
export const joinBotRoom = (botId) => {
  if (socket) {
    socket.emit('join:bot', { botId })
  }
}

// Leave bot status room
export const leaveBotRoom = (botId) => {
  if (socket) {
    socket.emit('leave:bot', { botId })
  }
}

export default {
  initSocket,
  getSocket,
  disconnectSocket,
  joinMusicRoom,
  leaveMusicRoom,
  joinBotRoom,
  leaveBotRoom
}
