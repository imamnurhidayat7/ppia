import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { MYSQL_SCHEMA, POSTGRES_SCHEMA, toMysqlSchema } from './generate-mysql-schema';

test('the committed MySQL schema matches prisma/schema.prisma', () => {
  const expected = toMysqlSchema(readFileSync(POSTGRES_SCHEMA, 'utf8'));
  assert.equal(
    readFileSync(MYSQL_SCHEMA, 'utf8'),
    expected,
    'prisma/mysql/schema.prisma is stale: run `npm run db:mysql:schema` and add a MySQL migration'
  );
});

test('the datasource becomes MySQL and keeps the same env vars', () => {
  const out = toMysqlSchema(`datasource db {
  provider  = "postgresql"
  // pooler notes
  url       = env("DATABASE_URL")
  directUrl = env("DIRECT_URL")
}`);
  assert.match(out, /provider\s+=\s+"mysql"/);
  assert.match(out, /url\s+=\s+env\("DATABASE_URL"\)/);
  assert.match(out, /directUrl\s+=\s+env\("DIRECT_URL"\)/);
  assert.doesNotMatch(out, /postgresql|pooler/);
});

test('free-text strings become TEXT while keys stay indexable', () => {
  const out = toMysqlSchema(`model Post {
  id       String  @id @default(cuid())
  slug     String  @unique
  title    String
  body     String? // HTML
  status   String  @default("draft")
  note     String  @default("") @db.Text
  authorId String
  author   User    @relation(fields: [authorId], references: [id])
  kind     String

  @@index([kind])
}`);
  assert.match(out, /id\s+String\s+@id @default\(cuid\(\)\)\n/);
  assert.match(out, /slug\s+String\s+@unique\n/);
  assert.match(out, /title\s+String @db\.Text\n/);
  assert.match(out, /body\s+String\? @db\.Text \/\/ HTML\n/);
  assert.match(out, /status\s+String\s+@default\("draft"\) @db\.VarChar\(1000\)\n/);
  assert.match(out, /note\s+String\s+@db\.Text\n/);
  assert.match(out, /authorId String\n/);
  assert.match(out, /kind\s+String\n/);
});

test('string lists become JSON arrays', () => {
  const out = toMysqlSchema(`model S {
  id    String   @id
  level String[] @default([])
}`);
  assert.match(out, /level Json\s+@default\("\[\]"\)\n/);
  assert.doesNotMatch(out, /String\[\]/);
});
