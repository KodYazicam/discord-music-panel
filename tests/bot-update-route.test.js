const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');

process.env.JWT_SECRET = 'bot-update-route-test-secret';

const dbModulePath = require.resolve('../src/database/db');
require.cache[dbModulePath] = {
    id: dbModulePath,
    filename: dbModulePath,
    loaded: true,
    exports: {
        userOperations: {
            getById: (id) => (Number(id) === 1 ? { id: 1, username: 'owner', role: 'admin' } : null)
        },
        botOperations: {
            getById: (id) => (id === 'bot-1' ? { id: 'bot-1', name: 'Bot One', created_by: 1 } : null),
            getAll: () => []
        },
        statisticsOperations: {},
        playlistOperations: {},
        settingOperations: {},
        guildOperations: {}
    }
};

const { setupRoutes } = require('../src/api/routes');

const token = jwt.sign({ id: 1, username: 'owner', role: 'admin' }, process.env.JWT_SECRET);

async function startServer(t, botManager) {
    const app = express();
    app.use(express.json());
    app.set('botManager', botManager);
    setupRoutes(app);

    const server = app.listen(0);
    await new Promise(resolve => server.once('listening', resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));

    return `http://127.0.0.1:${server.address().port}`;
}

function update(base, body) {
    return fetch(`${base}/api/bots/bot-1`, {
        method: 'PUT',
        headers: {
            Accept: 'application/json',
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify(body)
    });
}

test('PUT /bots/:id returns the sanitized updated bot on success', async (t) => {
    const sanitized = { id: 'bot-1', name: 'Renamed', prefix: '?', status: 'offline' };
    const updates = [];
    const base = await startServer(t, {
        updateBot: async (botId, body) => {
            updates.push({ botId, body });
            return { success: true, message: 'Bot updated successfully' };
        },
        getBot: (botId) => (botId === 'bot-1' ? sanitized : null)
    });

    const response = await update(base, { name: 'Renamed', prefix: '?' });

    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.success, true);
    assert.deepEqual(body.bot, sanitized);
    assert.equal(body.bot.token, undefined, 'the token must never be part of the response');
    assert.deepEqual(updates, [{ botId: 'bot-1', body: { name: 'Renamed', prefix: '?' } }]);
});

test('PUT /bots/:id does not attach a bot when the update fails', async (t) => {
    let getBotCalls = 0;
    const base = await startServer(t, {
        updateBot: async () => ({ success: false, message: 'Bot not found' }),
        getBot: () => {
            getBotCalls += 1;
            return { id: 'bot-1' };
        }
    });

    const response = await update(base, { name: 'Renamed' });

    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.success, false);
    assert.equal(body.bot, undefined);
    assert.equal(getBotCalls, 0);
});
