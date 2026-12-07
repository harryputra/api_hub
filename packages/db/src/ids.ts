import { v7 as uuidv7 } from 'uuid';

/** UUIDv7 dibangkitkan aplikasi: urut waktu sehingga ramah indeks B-tree (SDD §6.4). */
export function newId(): string {
  return uuidv7();
}
