const { test } = require('node:test');
const assert = require('node:assert/strict');

// startBot must dispose a stale, disconnected instance before replacing it:
// a discord.js client that is reconnecting after a gateway disconnect is not
// ready, but it is still logged in. Starting a second client for the same
// token would duplicate events and leak the old connection.

function installStubs(t) {
    const musicBotPath = require.resolve('../src/bot/MusicBot');
    const dbPath = require.resolve('../src/database/db');
    const botManagerPath = require.resolve('../src/bot/BotManager');
    const previousMusicBot = require.cache[musicBotPath];
    const previousDb = require.cache[dbPath];
    const created = [];
    const statuses = [];

    class FakeMusicBot {
        constructor(config) {
            this.config = config;
            this.started = false;
            created.push(this);
        }
        async start() {
            this.started = true;
        }
        isConnected() {
            return true;
        }
        async stop() {}
    }

    require.cache[musicBotPath] = {
        id: musicBotPath, filename: musicBotPath, loaded: true, exports: { MusicBot: FakeMusicBot }
    };
    require.cache[dbPath] = {
        id: dbPath,
        filename: dbPath,
        loaded: true,
        exports: {
            botOperations: {
                getById: () => ({
                    id: 'bot-1',
                    name: 'Test bot',
                    token: 'token',
                    client_id: 'client',
                    prefix: '!',
                    prefix_type: 'text'
                }),
                updateStatus: (botId, status) => statuses.push({ botId, status })
            }
        }
    };

    t.after(() => {
        if (previousMusicBot) require.cache[musicBotPath] = previousMusicBot;
        else delete require.cache[musicBotPath];
        if (previousDb) require.cache[dbPath] = previousDb;
        else delete require.cache[dbPath];
        delete require.cache[botManagerPath];
    });

    delete require.cache[botManagerPath];
    const { BotManager } = require('../src/bot/BotManager');
    const manager = new BotManager({}, { to: () => ({ emit() {} }), emit() {} });

    return { manager, FakeMusicBot, created, statuses };
}

test('startBot disposes a disconnected instance before replacing it', async (t) => {
    const { manager, FakeMusicBot, created } = installStubs(t);
    let stopCalls = 0;
    const stale = {
        isConnected: () => false,
        async stop() {
            stopCalls++;
        }
    };
    manager.bots.set('bot-1', stale);

    const result = await manager.startBot('bot-1');

    assert.equal(result.success, true);
    assert.equal(stopCalls, 1);
    assert.equal(created.length, 1);
    assert.equal(manager.bots.size, 1);
    assert.equal(manager.bots.get('bot-1'), created[0]);
    assert.ok(created[0] instanceof FakeMusicBot);
    assert.notEqual(manager.bots.get('bot-1'), stale);
});

test('startBot still rejects a connected instance without stopping it', async (t) => {
    const { manager, created } = installStubs(t);
    let stopCalls = 0;
    const running = {
        isConnected: () => true,
        async stop() {
            stopCalls++;
        }
    };
    manager.bots.set('bot-1', running);

    const result = await manager.startBot('bot-1');

    assert.deepEqual(result, { success: false, message: 'Bot is already running' });
    assert.equal(stopCalls, 0);
    assert.equal(created.length, 0);
    assert.equal(manager.bots.get('bot-1'), running);
});

test('startBot still restarts when the stale instance fails to stop', async (t) => {
    const { manager, created } = installStubs(t);
    let stopCalls = 0;
    const broken = {
        isConnected: () => false,
        async stop() {
            stopCalls++;
            throw new Error('client already gone');
        }
    };
    manager.bots.set('bot-1', broken);

    const result = await manager.startBot('bot-1');

    assert.equal(result.success, true);
    assert.equal(stopCalls, 1);
    assert.equal(manager.bots.get('bot-1'), created[0]);
});
