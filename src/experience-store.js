import {
  closeSync, constants, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, isAbsolute, join, normalize, parse, sep } from 'node:path';
import { fail } from './errors.js';

const MAX_BYTES = 2 * 1024 * 1024;
const invalidPath = () => fail('EXPERIENCE_PATH', 'Expected a private local experience file, not a link or shared file');
const locked = () => fail('EXPERIENCE_LOCKED', 'Experience storage has another owner or a stale lock; inspect before recovery');

function directory(file, create = false) {
  if (typeof file !== 'string' || !isAbsolute(file) || /^[\\/]{2}/.test(file) || normalize(file) !== file ||
      file.endsWith(sep) || file === parse(file).root || file.includes('\0')) invalidPath();
  const root = parse(file).root;
  if (process.platform === 'win32' && (!/^[A-Z]:\\$/i.test(root) || /[:]|[. ](?:\\|$)/.test(file.slice(root.length)))) invalidPath();
  let here = root;
  // Do not follow a link in an ancestor, even to create a missing subdirectory.
  for (const name of dirname(file).slice(root.length).split(sep).filter(Boolean)) {
    here = join(here, name);
    if (create && !lstatSync(here, { throwIfNoEntry: false })) mkdirSync(here, { mode: 0o700 });
    const stat = lstatSync(here);
    if (!stat.isDirectory() || stat.isSymbolicLink()) invalidPath();
  }
  if (process.platform !== 'win32') {
    const parent = lstatSync(here);
    if (parent.uid !== process.getuid() || (parent.mode & 0o022)) invalidPath();
  }
  return here;
}

function read(file, limit) {
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return undefined;
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 ||
      (process.platform !== 'win32' && ((stat.mode & 0o077) || stat.uid !== process.getuid()))) invalidPath();
  if (stat.size > limit) fail('EXPERIENCE_LIMIT', 'Experience file exceeds its size limit');
  const fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const actual = fstatSync(fd);
    if (!actual.isFile() || actual.ino !== stat.ino || actual.dev !== stat.dev || actual.size !== stat.size) invalidPath();
    return readFileSync(fd, 'utf8');
  } finally { closeSync(fd); }
}

function create(file, value) {
  const fd = openSync(file, 'wx', 0o600);
  try {
    try {
      writeFileSync(fd, value);
      fsyncSync(fd);
    } finally { closeSync(fd); }
  } catch (error) {
    unlinkSync(file);
    throw error;
  }
}

/** Own exactly one bounded snapshot independently of the append-only audit log. */
export class ExperienceFile {
  #file;
  #dir;
  #lock;
  #owner = JSON.stringify({ pid: process.pid, owner: randomUUID() });
  #previous;
  #closed = false;

  constructor(file) {
    this.#file = file;
    this.#dir = directory(file, true);
    this.#lock = file + '.lock';
    try { create(this.#lock, this.#owner); }
    catch (error) {
      if (error.code === 'EEXIST') locked();
      throw error;
    }
    try { this.#previous = read(file, MAX_BYTES); }
    catch (error) { this.close(); throw error; }
  }

  #assertOwner() {
    if (this.#closed) fail('EXPERIENCE_CLOSED', 'Experience storage is closed');
    if (directory(this.#file) !== this.#dir || read(this.#lock, 256) !== this.#owner) locked();
  }

  load() {
    this.#assertOwner();
    if (read(this.#file, MAX_BYTES) !== this.#previous) fail('EXPERIENCE_CHANGED', 'Experience storage changed outside the owner');
    return this.#previous;
  }

  save(snapshot) {
    const text = JSON.stringify(snapshot);
    if (Buffer.byteLength(text) > MAX_BYTES) fail('EXPERIENCE_LIMIT', 'Experience storage is full');
    const temporary = join(this.#dir, `.experience-${randomUUID()}.tmp`);
    this.load();
    create(temporary, text);
    try {
      this.load();
      renameSync(temporary, this.#file);
      this.#previous = text;
    } catch (error) {
      unlinkSync(temporary);
      throw error;
    }
  }

  close() {
    if (this.#closed) return;
    this.#assertOwner();
    unlinkSync(this.#lock);
    this.#closed = true;
  }
}
