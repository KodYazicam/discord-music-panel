const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Collection } = require('discord.js');
const { loadCommands, registerCommands } = require('../src/bot/commands');

function resolve(commands, name) {
    return commands.get(name) || commands.find(command => command.aliases?.includes(name));
}

test('no text command name or alias is declared twice', () => {
    const commands = loadCommands();
    const owners = new Map();

    for (const command of commands.values()) {
        for (const name of [command.name, ...(command.aliases || [])]) {
            assert.equal(
                owners.has(name),
                false,
                `"${name}" is declared by both ${owners.get(name)} and ${command.name}`
            );
            owners.set(name, command.name);
        }
    }
});

test('atla resolves to skip and git resolves to jump', () => {
    const commands = loadCommands();

    assert.equal(resolve(commands, 'atla')?.name, 'skip');
    assert.equal(resolve(commands, 'git')?.name, 'jump');
});

test('registerCommands rejects a duplicate alias', () => {
    const commands = new Collection();

    assert.throws(
        () => registerCommands(commands, [
            { name: 'skip', aliases: ['atla'] },
            { name: 'jump', aliases: ['atla'] }
        ]),
        /Duplicate command name or alias "atla" declared by "skip" and "jump"/
    );
});

test('registerCommands rejects an alias that shadows a command name', () => {
    const commands = new Collection();

    assert.throws(
        () => registerCommands(commands, [
            { name: 'play', aliases: [] },
            { name: 'search', aliases: ['play'] }
        ]),
        /Duplicate command name or alias "play" declared by "play" and "search"/
    );
});
