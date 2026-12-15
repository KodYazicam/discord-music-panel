const { test } = require('node:test');
const assert = require('node:assert/strict');

// The dashboard never receives the stored token, so saving the Settings page
// must not erase it: updateBot treats an empty token as "keep the old one".

const dbPath = require.resolve('../src/database/db');
const botManagerPath = require.resolve('../src/bot/BotManager');
const previousDb = require.cache[dbPath];
const updates = [];

require.cache[dbPath] = {
    id: dbPath,
    filename: dbPath,
    loaded: true,
    exports: {
        botOperations: {
            getById: () => ({ id: 'bot-1', name: 'Bot', token: 'encrypted-stored-token' }),
            update: (botId, dbUpdates) => updates.push({ botId, dbUpdates })
        },
        guildOperations: {}
    }
};
delete require.cache[botManagerPath];

const { BotManager } = require('../src/bot/BotManager');

function createManager() {
    return new BotManager({}, { to: () => ({ emit() {} }), emit() {} });
}

test.after(() => {
    if (previousDb) require.cache[dbPath] = previousDb;
    else delete require.cache[dbPath];
    delete require.cache[botManagerPath];
});

test('an empty or whitespace token is not written to the database', async () => {
    updates.length = 0;
    const manager = createManager();

    assert.equal((await manager.updateBot('bot-1', { token: '' })).success, true);
    assert.equal((await manager.updateBot('bot-1', { token: '   ' })).success, true);

    assert.equal(updates.length, 2);
    assert.equal(updates[0].dbUpdates.token, undefined);
    assert.equal(updates[1].dbUpdates.token, undefined);
});

test('a real token still replaces the stored one', async () => {
    updates.length = 0;
    const manager = createManager();

    await manager.updateBot('bot-1', { token: 'new-token-123', name: 'Renamed' });

    assert.equal(updates[0].dbUpdates.token, 'new-token-123');
    assert.equal(updates[0].dbUpdates.name, 'Renamed');
});
