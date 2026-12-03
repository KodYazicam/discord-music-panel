const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ActivityType } = require('discord.js');

const { MusicBot } = require('../src/bot/MusicBot');

function createBotWithActivityStub(config) {
    const calls = [];
    const bot = new MusicBot(
        {
            id: 'bot-1',
            name: 'Test Bot',
            token: 'token',
            clientId: 'client-1',
            prefix: '!',
            prefixType: 'text',
            ...config
        },
        {},
        { emit() {}, to: () => ({ emit() {} }) }
    );
    bot.client.user = {
        setActivity(text, options) {
            calls.push({ text, options });
        }
    };
    return { bot, calls };
}

test('MusicBot.updateActivity honors PLAYING (ActivityType.Playing = 0) and saved activityText', () => {
    const { bot, calls } = createBotWithActivityStub({
        activityType: 'PLAYING',
        activityText: 'chill beats'
    });

    bot.updateActivity();

    assert.deepEqual(calls, [
        { text: 'chill beats', options: { type: ActivityType.Playing } }
    ]);
});

test('MusicBot.updateActivity falls back to Listening and <prefix>help when activity settings are missing or unknown', () => {
    const { bot, calls } = createBotWithActivityStub({
        prefix: '?',
        activityType: 'UNKNOWN_MODE',
        activityText: ''
    });

    bot.updateActivity();

    assert.deepEqual(calls, [
        { text: '?help', options: { type: ActivityType.Listening } }
    ]);
});

test('MusicBot.updateConfig re-applies presence for PLAYING and cleared activityText', () => {
    const { bot, calls } = createBotWithActivityStub({
        prefix: '!',
        activityType: 'WATCHING',
        activityText: 'initial'
    });

    bot.updateConfig({ activityType: 'PLAYING', activityText: 'music' });
    bot.updateConfig({ activityText: '' });

    assert.deepEqual(calls, [
        { text: 'music', options: { type: ActivityType.Playing } },
        { text: '!help', options: { type: ActivityType.Playing } }
    ]);
});

test('BotManager.startBot forwards stored activity_type and activity_text to MusicBot', async () => {
    const musicBotPath = require.resolve('../src/bot/MusicBot');
    const dbPath = require.resolve('../src/database/db');
    const previousMusicBot = require.cache[musicBotPath];
    const previousDb = require.cache[dbPath];
    let captured = null;

    class FakeMusicBot {
        constructor(config) {
            captured = config;
        }
        async start() {}
        isConnected() {
            return true;
        }
    }

    require.cache[musicBotPath] = {
        id: musicBotPath,
        filename: musicBotPath,
        loaded: true,
        exports: { MusicBot: FakeMusicBot }
    };
    require.cache[dbPath] = {
        id: dbPath,
        filename: dbPath,
        loaded: true,
        exports: {
            botOperations: {
                getById: () => ({
                    id: 'bot-1',
                    name: 'Activity bot',
                    token: 'token',
                    client_id: 'client',
                    prefix: '!',
                    prefix_type: 'text',
                    volume: 80,
                    max_queue_size: 500,
                    default_search_engine: 'youtube',
                    announce_songs: 1,
                    delete_bot_messages: 0,
                    stay_in_channel: 0,
                    dj_role_id: null,
                    activity_type: 'PLAYING',
                    activity_text: 'music'
                }),
                updateStatus: () => {}
            }
        }
    };

    try {
        delete require.cache[require.resolve('../src/bot/BotManager')];
        const { BotManager } = require('../src/bot/BotManager');
        const manager = new BotManager({}, { to: () => ({ emit() {} }), emit() {} });
        const result = await manager.startBot('bot-1');
        assert.equal(result.success, true);
        assert.equal(captured.activityType, 'PLAYING');
        assert.equal(captured.activityText, 'music');
    } finally {
        if (previousMusicBot) require.cache[musicBotPath] = previousMusicBot;
        else delete require.cache[musicBotPath];
        if (previousDb) require.cache[dbPath] = previousDb;
        else delete require.cache[dbPath];
    }
});
