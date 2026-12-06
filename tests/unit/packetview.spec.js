import { describe, it, expect } from 'vitest'
import PacketView from '@/components/PacketView.vue'
import { normalizePacket } from '@/services/defs.js'

// QUIRKS ORDERING as COSMOS 7.4.1 returns it from get_all_tlm: items placed
// from the end after the rest, derived items last (Packet#as_json order).
const raw = {
  target_name: 'QUIRKS',
  packet_name: 'ORDERING',
  items: [
    ['A_AT_0', 0, 16],
    ['ADDED_LATER_AT_8', 8, 8],
    ['WORD_AT_16', 16, 16],
    ['BIT_15_OF_WORD', 16, 1],
    ['C_AT_64', 64, 16],
    ['FILL_TO_TAIL', 80, -64, 'BLOCK'],
    ['ADDED_LATER_APPEND', 144, 16],
    ['TAIL_MINUS_64', -64, 32],
    ['TAIL_MINUS_32', -32, 32],
    ['RECEIVED_COUNT', 0, 0, 'DERIVED'],
    ['DERIVED_FIRST', 0, 0, 'DERIVED'],
  ].map(([name, bit_offset, bit_size, data_type = 'UINT']) => ({
    name,
    bit_offset,
    bit_size,
    data_type,
  })),
}
const packet = normalizePacket(raw, 'tlm', 'QUIRKS')
const apiOrder = raw.items.map((i) => i.name)

const ctx = (p = packet) => {
  const c = { packet: p, defaultText: PacketView.methods.defaultText }
  c.rows = PacketView.computed.rows.call(c)
  c.headers = PacketView.computed.headers.call(c)
  return c
}

describe('PacketView ordering', () => {
  it('shows items in the order COSMOS sends them, the same as the tree', () => {
    expect(ctx().rows.map((r) => r.name)).toEqual(apiOrder)
  })

  it('sorts the Offset column by layout, not by the offset text', () => {
    const { rows, headers } = ctx()
    const { sortRaw } = headers.find((h) => h.key === 'offset')
    const shuffled = [...rows].reverse()
    expect(shuffled.sort(sortRaw).map((r) => r.name)).toEqual(apiOrder)
  })

  it('clears a column sort when another packet opens', () => {
    const vm = {
      sortBy: [{ key: 'name', order: 'asc' }],
      scrollToSelected() {},
    }
    const watch = PacketView.watch.packet
    watch.call(vm, packet, packet)
    expect(vm.sortBy).toHaveLength(1)
    watch.call(vm, { ...packet, name: 'OTHER' }, packet)
    expect(vm.sortBy).toEqual([])
    vm.sortBy = [{ key: 'name', order: 'asc' }]
    watch.call(vm, { ...packet, kind: 'cmd' }, packet)
    expect(vm.sortBy).toEqual([])
  })
})
