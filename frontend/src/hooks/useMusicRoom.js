import { useEffect } from 'react'
import { joinMusicRoom, leaveMusicRoom } from '../utils/socket'

// Subscribe the page to the per-guild Socket.IO room that carries music
// updates (queue, playback, volume), and unsubscribe when it unmounts.
export function useMusicRoom(botId, guildId) {
  useEffect(() => {
    if (!botId || !guildId) return undefined

    joinMusicRoom(botId, guildId)
    return () => leaveMusicRoom(botId, guildId)
  }, [botId, guildId])
}
