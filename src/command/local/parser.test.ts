import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeLocalText, parsePrairiePhrase } from './internal/parser.ts';

function parseLocalCommand(text: string) {
  return parsePrairiePhrase(normalizeLocalText(text));
}

test('parses the existing build aliases', () => {
  for (const text of [
    '造一间小屋', '造房子', '在我前面建一座木屋', '帮我在前面建造木屋',
    '请帮我在我前面搭一个能走进去的房子',
  ]) {
    assert.deepEqual(parseLocalCommand(text), { type: 'build' }, text);
  }
});

test('parses the one-floor aliases and optional door-preservation wording', () => {
  for (const text of [
    '加一层', '给刚才那间加一层', '给刚才的小屋再加一层', '把那间小屋再加一层别动门',
    '小屋加一层，保留原来的门', '房子再加一层',
  ]) {
    assert.deepEqual(parseLocalCommand(text), { type: 'add-floor' }, text);
  }
});

test('parses the existing undo aliases', () => {
  for (const text of [
    '撤销', '撤回', '撤销刚才', '撤销刚才的操作', '撤回刚才那次', '撤销上一步', '撤回上一笔',
  ]) {
    assert.deepEqual(parseLocalCommand(text), { type: 'undo' }, text);
  }
});

test('returns the existing door material for every supported color', () => {
  for (const [text, color] of [
    ['把门刷成红色', '#aa3a2b'], ['把门刷成蓝色', '#315ebf'],
    ['将刚才那间的门改成绿', '#307e57'], ['把小屋的门涂成黄色', '#cb9129'],
    ['将房子的门改为棕色', '#995d39'],
  ]) {
    assert.deepEqual(parseLocalCommand(text), { type: 'paint-door', color }, text);
  }
});

test('applies NFKC before removing precisely the existing whitespace and punctuation', () => {
  assert.equal(normalizeLocalText('　请﹐造、一间\t小屋｡！？\n'), '请造一间小屋');
  assert.deepEqual(parseLocalCommand('　请﹐造、一间\t小屋｡！？\n'), { type: 'build' });
  assert.deepEqual(parsePrairiePhrase('把门刷成蓝色'), { type: 'paint-door', color: '#315ebf' });
  assert.equal(normalizeLocalText('他说：「造一间小屋」'), '他说:「造一间小屋」');
});

test('leaves blank, ambiguous, unsupported, negated and composite inputs unmatched', () => {
  for (const text of [
    '', '　？！', '不要造一间小屋', '请不要撤销', '造一间小屋，然后撤销',
    '给刚才那间加两层', '把门刷成紫色', '把门刷成', '把左手边的门改成蓝色',
    '把那个入口挪到那边', '取消施工', '造一间小屋：能走进去', '造一间小屋\u200b',
  ]) {
    assert.equal(parseLocalCommand(text), null, text);
  }
});

test('supports 创造一个小屋 alongside 建造/造/搭 phrases on the local fast-path', () => {
  assert.deepEqual(parsePrairiePhrase(normalizeLocalText('创造一个小屋')), { type: 'build' });
  assert.deepEqual(parsePrairiePhrase(normalizeLocalText('请帮我创造一间能走进去的小屋')), { type: 'build' });
});
