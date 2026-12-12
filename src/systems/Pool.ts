/**
 * Pool — Generic object pool with pre-allocation.
 * Avoids GC pressure from frequent creation/destruction of bullets, particles, etc.
 */
export interface Poolable {
  /** Whether this object is currently active/in-use */
  active: boolean;
  /** Internal index to track position in active list (used for O(1) release) */
  poolIndex: number;
  /** Reset the object to its initial state for reuse */
  reset(): void;
}

export class Pool<T extends Poolable> {
  private activeItems: T[] = [];
  private inactiveItems: T[] = [];
  private factory: () => T;
  private maxSize: number;

  constructor(factory: () => T, initialSize: number, maxSize = initialSize * 2) {
    this.factory = factory;
    this.maxSize = maxSize;

    // Pre-allocate
    for (let i = 0; i < initialSize; i++) {
      const item = this.factory();
      item.active = false;
      item.poolIndex = -1;
      this.inactiveItems.push(item);
    }
  }

  /**
   * Get an inactive item from the pool, or create a new one if space allows.
   * Returns null if pool is at max capacity and all items are active.
   */
  acquire(): T | null {
    let item: T | null = null;

    if (this.inactiveItems.length > 0) {
      item = this.inactiveItems.pop()!;
    } else if (this.activeItems.length + this.inactiveItems.length < this.maxSize) {
      // Grow if under max size
      item = this.factory();
    }

    if (item) {
      // Reset on acquire as well as release: an item that left the active
      // list through some other path (or was never released properly)
      // must not come back with stale state. reset() may clear
      // active/poolIndex, so it runs before we set them.
      item.reset();
      item.active = true;
      item.poolIndex = this.activeItems.length;
      this.activeItems.push(item);
      return item;
    }

    return null;
  }

  /**
   * Release an item back to the pool.
   */
  release(item: T): void {
    // Key on poolIndex, not `active`: an item may have set active=false
    // itself (e.g. a missile that expired or was shot down) while still
    // occupying a slot in activeItems. Releasing it must still reclaim
    // the slot, otherwise the pool leaks until it is exhausted.
    if (item.poolIndex < 0) return;

    // Constant-time removal: swap with last element
    const index = item.poolIndex;
    const lastIdx = this.activeItems.length - 1;
    
    if (index !== lastIdx) {
      const lastItem = this.activeItems[lastIdx];
      this.activeItems[index] = lastItem;
      lastItem.poolIndex = index;
    }
    
    this.activeItems.pop();
    item.poolIndex = -1;
    item.active = false;
    item.reset();
    this.inactiveItems.push(item);
  }

  /**
   * Get all currently active items. This is the live internal array:
   * release() swap-removes from it, so iterate backwards (or use
   * forEach) if the loop body can release items.
   */
  getActive(): T[] {
    return this.activeItems;
  }

  /**
   * Get total pool size (active + inactive).
   */
  get size(): number {
    return this.activeItems.length + this.inactiveItems.length;
  }

  /**
   * Get number of currently active items.
   */
  get activeCount(): number {
    return this.activeItems.length;
  }

  /**
   * Visit every active item. Iterates backwards so the callback may
   * release the item it was given: release() swap-removes by moving the
   * last element into the freed slot, and going backwards that element
   * has already been visited, so nothing is skipped or visited twice.
   * (Releasing some *other* item from inside the callback is not safe.)
   */
  forEach(callback: (item: T) => void): void {
    for (let i = this.activeItems.length - 1; i >= 0; i--) {
      callback(this.activeItems[i]);
    }
  }

  releaseAll(): void {
    // Robust clear: reset all currently active items and move to inactive
    for (let i = 0; i < this.activeItems.length; i++) {
      const item = this.activeItems[i];
      item.active = false;
      item.poolIndex = -1;
      item.reset();
      this.inactiveItems.push(item);
    }
    this.activeItems.length = 0;
  }
}
