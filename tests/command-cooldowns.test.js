const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Events } = require('discord.js');

// Replace the database module before MusicBot is loaded so these tests never
// touch SQLite or the on-disk database.
const dbModulePath = require.resolve('../src/database/db');
require.cache[dbModulePath] = {
    id: dbModulePath,
    filename: dbModulePath,
    loaded: true,
    exports: {
        guildOperations: { getSettings: () => null, upsert: () => {}, remove: () => {} },
        statisticsOperations: { increment: () => {} },
        logOperations: { add: () => {} }
    }
};

const { MusicBot } = require('../src/bot/MusicBot');

const flush = () => new Promise(resolve => setImmediate(resolve));
const guild = { id: 'guild-1', ownerId: 'owner-1' };

function createBot(t) {
    const bot = new MusicBot({
        id: 'bot-1',
        name: 'Test Bot',
        prefix: '!',
        prefixType: 'text',
        volume: 100
    }, null, null);
    t.after(() => bot.client.destroy());
    return bot;
}

function createMessage(content) {
    const replies = [];
    return {
        replies,
        value: {
            author: { bot: false, id: 'user-1' },
            guild,
            channelId: 'channel-1',
            channel: { id: 'channel-1' },
            member: { id: 'user-1', roles: { cache: new Map() }, permissions: { has: () => false } },
            content,
            deletable: false,
            reply: async payload => (replies.push(payload), payload)
        }
    };
}

test('every alias of a command shares one cooldown', async t => {
    const bot = createBot(t);
    const executed = [];
    bot.commands.set('play', {
        name: 'play',
        aliases: ['p'],
        cooldown: 0.2,
        execute: async () => executed.push('play')
    });

    const first = createMessage('!play');
    bot.client.emit(Events.MessageCreate, first.value);
    await flush();
    assert.deepEqual(executed, ['play']);

    const alias = createMessage('!p');
    bot.client.emit(Events.MessageCreate, alias.value);
    await flush();

    assert.deepEqual(executed, ['play'], 'the alias must not start a second run');
    assert.match(alias.replies[0], /Please wait .* `play` again/);
});

test('the cooldown starts before a slow command finishes', async t => {
    const bot = createBot(t);
    const executed = [];
    let release;
    bot.commands.set('slow', {
        name: 'slow',
        cooldown: 0.2,
        execute: () => {
            executed.push('slow');
            return new Promise(resolve => {
                release = resolve;
            });
        }
    });

    const first = createMessage('!slow');
    bot.client.emit(Events.MessageCreate, first.value);
    await flush();
    assert.deepEqual(executed, ['slow']);

    // The first run is still awaiting; a second invocation must already see
    // the cooldown instead of starting a parallel execution.
    const second = createMessage('!slow');
    bot.client.emit(Events.MessageCreate, second.value);
    await flush();

    assert.deepEqual(executed, ['slow']);
    assert.match(second.replies[0], /Please wait/);

    release();
    await flush();
});
