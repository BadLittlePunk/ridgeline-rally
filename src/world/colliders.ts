// Static circular colliders (tree trunks, rocks, posts) in a spatial hash.
export interface Collider { x: number; z: number; r: number; top: number; bottom: number; kind: string; hit?: number; }

export class Colliders {
  private cell = 16;
  private map = new Map<number, Collider[]>();
  list: Collider[] = [];
  private key(i: number, j: number) { return (i + 4096) * 8192 + (j + 4096); }
  /** hashR: radius to register over (for moving colliders, their whole sweep) */
  add(c: Collider, hashR = c.r) {
    this.list.push(c);
    const i0 = Math.floor((c.x - hashR) / this.cell), i1 = Math.floor((c.x + hashR) / this.cell);
    const j0 = Math.floor((c.z - hashR) / this.cell), j1 = Math.floor((c.z + hashR) / this.cell);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const k = this.key(i, j);
      let a = this.map.get(k);
      if (!a) { a = []; this.map.set(k, a); }
      a.push(c);
    }
  }
  query(x: number, z: number, out: Collider[]): Collider[] {
    out.length = 0;
    const i0 = Math.floor((x - 3) / this.cell), i1 = Math.floor((x + 3) / this.cell);
    const j0 = Math.floor((z - 3) / this.cell), j1 = Math.floor((z + 3) / this.cell);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const a = this.map.get(this.key(i, j));
      if (a) for (const c of a) if (!out.includes(c)) out.push(c);
    }
    return out;
  }
}
