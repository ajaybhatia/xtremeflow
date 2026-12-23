#!/usr/bin/env node
// Checks that the skill is publishable: frontmatter within the Agent Skills
// limits, every referenced file present, no orphan files, versions in step,
// and every `xf` command the documents show accepted by the real CLI.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKILL = path.join(ROOT, 'skills/xtremeflow');
const problems = [];
const check = (ok, message) => ok || problems.push(message);
// A Windows checkout may carry CRLF line endings: read every document as LF.
const read = (...parts) => fs.readFileSync(path.join(...parts), 'utf8').replace(/\r\n/g, '\n');
const json = (...parts) => JSON.parse(read(...parts));
const list = (dir) => fs.readdirSync(path.join(SKILL, dir)).map((name) => `${dir}/${name}`);

function frontmatter(text) {
  const [, head] = text.match(/^---\n([\s\S]*?)\n---\n/) ?? [];
  if (!head) return null;
  const fields = {};
  let parent = null;
  for (const line of head.split('\n')) {
    const [, indent, key, value] = line.match(/^(\s*)([\w-]+):\s*(.*)$/) ?? [];
    if (!key) continue;
    if (!indent) parent = value ? null : key;
    fields[indent && parent ? `${parent}.${key}` : key] = value.replace(/^"(.*)"$/, '$1');
  }
  return fields;
}

// ---------- the skill ----------

const skill = read(SKILL, 'SKILL.md');
const meta = frontmatter(skill) ?? {};
check(meta.name === path.basename(SKILL), `SKILL.md name "${meta.name}" must match its directory`);
check(/^[a-z0-9]+(-[a-z0-9]+)*$/.test(meta.name ?? '') && meta.name.length <= 64, 'SKILL.md name must be lowercase letters, digits and single hyphens, 64 characters at most');
check(meta.description?.length > 0 && meta.description.length <= 1024, `SKILL.md description must be 1 to 1024 characters (is ${meta.description?.length ?? 0})`);
check((meta.compatibility ?? '').length <= 500, 'SKILL.md compatibility must be 500 characters at most');
check(meta.license === 'MIT' && meta['metadata.author'] === 'Ajay Bhatia', 'SKILL.md must carry the license and the author');
check(skill.split('\n').length <= 500, `SKILL.md must stay under 500 lines (is ${skill.split('\n').length})`);

// ---------- files the documents point to ----------

const docs = ['SKILL.md', ...list('references'), ...list('roles'), ...list('assets/templates'), 'assets/activation/AGENTS.block.md'];
const text = Object.fromEntries(docs.map((file) => [file, read(SKILL, file)]));
const pointer = /`((?:references|roles|assets|scripts)\/[\w./-]+\.(?:md|mjs|json))`/g;
const mentioned = new Set();
for (const [file, body] of Object.entries(text)) {
  for (const [, target] of body.matchAll(pointer)) {
    mentioned.add(target);
    check(fs.existsSync(path.join(SKILL, target)), `${file} points to ${target}, which does not exist`);
  }
  const sibling = file.startsWith('references/') && body.match(/`(?!references\/)[a-z-]+\.md`/g)?.filter((name) => fs.existsSync(path.join(SKILL, 'references', name.slice(1, -1))));
  check(!sibling?.length, `${file} names ${sibling} without the references/ prefix`);
}
const everything = Object.values(text).join('\n');
for (const file of [...list('references'), ...list('assets/templates')]) check(mentioned.has(file), `${file} is never referenced`);
for (const file of list('roles')) check(everything.includes(path.basename(file, '.md')), `${file} is never referenced`);

// ---------- roles ----------

const hosts = json(SKILL, 'assets/hosts.json').hosts;
for (const file of list('roles')) {
  const role = frontmatter(text[file]) ?? {};
  check(role.name === path.basename(file, '.md'), `${file}: name must match the file name`);
  check(role.description?.length > 0 && !role.description.includes(': '), `${file}: description must be a plain one-line scalar`);
  check(['haiku', 'sonnet', 'opus', 'fable'].includes(role.model), `${file}: model must be a Claude alias, which activation maps to other hosts`);
  check(['low', 'medium', 'high', 'xhigh', 'max'].includes(role.effort), `${file}: unknown effort "${role.effort}"`);
  for (const host of ['antigravity', 'codex']) check(hosts[host].model[role.model], `${file}: hosts.json has no ${host} model for ${role.model}`);
}

// ---------- versions ----------

const version = meta['metadata.version'];
const manifest = json(ROOT, '.claude-plugin/plugin.json');
check(manifest.version === version, `plugin.json version ${manifest.version} differs from SKILL.md ${version}`);
check(json(ROOT, 'package.json').version === version, `package.json version differs from SKILL.md ${version}`);
check(read(ROOT, 'CHANGELOG.md').includes(`## ${version}`), `CHANGELOG.md has no entry for ${version}`);
check(manifest.agents.length === list('roles').length && manifest.agents.every((file) => fs.existsSync(path.join(ROOT, file))), 'plugin.json must list every role file');
json(ROOT, '.claude-plugin/marketplace.json');
json(ROOT, 'hooks/hooks.json');

// ---------- every xf command the documents show is real ----------

const xf = spawnSync(process.execPath, [path.join(SKILL, 'scripts/xf.mjs'), 'help'], { encoding: 'utf8' });
const usage = xf.stdout;
const commandsIn = (help) => new Set([...help.matchAll(/^ {2}([a-z-]+)/gm)].map(([, name]) => name));
const optionsIn = (help) => new Set(help.match(/--[a-z-]+/g));
const commands = commandsIn(usage);
const options = optionsIn(usage);
const ticketHelp = spawnSync(process.execPath, [path.join(SKILL, 'scripts/xf-ticket.mjs'), 'help'], { encoding: 'utf8' }).stdout;
const ticketCommands = commandsIn(ticketHelp);
const ticketOptions = optionsIn(ticketHelp);
const choices = (pattern) => usage.match(pattern)[1].split('|');
const alone = usage.match(/never in a chain: ([a-z, -]+)/)[1].split(', ');
const values = [
  [/^gate open ([a-z-]+)/, choices(/gate open <([a-z|-]+)>/)],
  [/^set-status ([a-z-]+)/, choices(/set-status <([a-z|-]+)>/)],
  [/^ticket set \S+ ([a-z-]+)/, choices(/ticket set <id> <([a-z|-]+)>/)],
  [/^review \S+ ([a-z-]+)/, choices(/review <ticket> <([a-z|-]+)>/)],
];
const shown = { ...text, 'README.md': read(ROOT, 'README.md'), 'hooks/session-start.md': read(ROOT, 'hooks/session-start.md') };
for (const [file, body] of Object.entries(shown)) {
  const code = (body.match(/```[\s\S]*?```|`[^`\n]+`/g) ?? []).join('\n');
  // A line that begins with + goes on the call above it.
  const calls = code.replace(/\n\s*(?=\+ )/g, ' ').matchAll(/(?:^|[\s`(])xf ([a-z-]+[^`\n]*)/gm);
  for (const [i, part, all] of [...calls].flatMap(([, line]) => line.split(/\s\+(?=\s|$)(?=(?:[^"]*"[^"]*")*[^"]*$)/).map((part, i, all) => [i, part.trim(), all]))) {
    const [, command, rest] = part.match(/^(\S*)(.*)$/);
    const call = `${i ? '+' : 'xf'} ${part}`;
    check(all.length === 1 || !alone.includes(command), `${file}: "${call}" does not go in a chain`);
    check(commands.has(command), `${file}: "${call}" is not an xf command`);
    for (const option of rest.split(' -- ')[0].match(/--[a-z-]+/g) ?? []) check(options.has(option), `${file}: "${call}" uses ${option}, which xf does not have`);
    for (const [pattern, allowed] of values) {
      const [, value] = `${command}${rest}`.match(pattern) ?? [];
      check(!value || allowed.includes(value), `${file}: "${call}": ${value} is not one of ${allowed.join(', ')}`);
    }
  }
  for (const [, rest] of code.matchAll(/(?:^|[\s`(])xf-run\b([^`\n]*)/gm))
    for (const option of rest.split(' -- ')[0].match(/--[a-z-]+/g) ?? []) check(options.has(option), `${file}: "xf-run${rest}" uses ${option}, which xf-run does not have`);
  for (const [, command, rest] of code.matchAll(/(?:^|[\s`(])xf-ticket +([^\s`]+)([^`\n]*)/gm)) {
    const call = `xf-ticket ${command}${rest}`;
    check(ticketCommands.has(command), `${file}: "${call}" is not an xf-ticket command`);
    for (const option of rest.match(/--[a-z-]+/g) ?? []) check(ticketOptions.has(option), `${file}: "${call}" uses ${option}, which xf-ticket does not have`);
  }
}

if (problems.length) {
  process.stderr.write(`${problems.length} problem(s):\n- ${problems.join('\n- ')}\n`);
  process.exit(1);
}
process.stdout.write(`skill ok: ${docs.length} documents, ${commands.size} xf commands, version ${version}\n`);
