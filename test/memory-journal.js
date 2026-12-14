export class MemoryJournal {
  records = [];
  load() { return structuredClone(this.records); }
  append(record) { this.records.push(structuredClone(record)); }
  close() {}
}
