/*
 * Generates a large synthetic target in COSMOS Packet#as_json shape.
 * Default: 500 packets x 200 items = 100,000 items (design doc stress target).
 * Deterministic (seeded) so perf runs are comparable.
 */

const SUBSYSTEMS = [
  'PWR',
  'ADCS',
  'THERM',
  'COMM',
  'PROP',
  'CDH',
  'PAYLOAD',
  'GNC',
  'MECH',
  'EPS',
]
const QUANTITIES = [
  ['VOLTAGE', 'Voltage', ['VOLTS', 'V']],
  ['CURRENT', 'Current', ['AMPS', 'A']],
  ['TEMP', 'Temperature', ['CELSIUS', 'C']],
  ['PRESSURE', 'Pressure', ['KILOPASCALS', 'kPa']],
  ['RATE', 'Angular rate', ['DEGREES_PER_SECOND', 'deg/s']],
  ['COUNT', 'Counter', null],
  ['STATUS', 'Status word', null],
  ['MODE', 'Operating mode', null],
  ['ANGLE', 'Angle', ['DEGREES', 'deg']],
  ['POWER', 'Power', ['WATTS', 'W']],
]

function rng(seed) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

export function generateStressTarget({
  name = 'STRESS',
  packets = 500,
  itemsPerPacket = 200,
  cmdPackets = 50,
  seed = 42,
} = {}) {
  const rand = rng(seed)
  const tlm = []
  const cmd = []
  for (let p = 0; p < packets; p++) {
    const isCmd = p < cmdPackets
    const sub = SUBSYSTEMS[p % SUBSYSTEMS.length]
    const pktName = `${sub}_${isCmd ? 'CMD' : 'PKT'}_${String(p).padStart(3, '0')}`
    const items = []
    let bit = 0
    for (let i = 0; i < itemsPerPacket; i++) {
      const [qName, qDesc, units] = QUANTITIES[(i + p) % QUANTITIES.length]
      const bits = [8, 16, 32][Math.floor(rand() * 3)]
      const dataType =
        qName === 'STATUS' || qName === 'MODE' || qName === 'COUNT'
          ? 'UINT'
          : rand() < 0.5
            ? 'FLOAT'
            : 'INT'
      const size = dataType === 'FLOAT' ? 32 : bits
      const it = {
        name: `${sub}_${qName}${i}`,
        key: `${sub}_${qName}${i}`,
        bit_offset: bit,
        bit_size: size,
        data_type: dataType,
        endianness: 'BIG_ENDIAN',
        overflow: 'ERROR',
        overlap: false,
        create_index: null,
        hidden: false,
        description: `${sub} ${qDesc.toLowerCase()} sensor ${i} in packet ${p}`,
        required: false,
        obfuscate: false,
        limits: {},
      }
      bit += size
      if (units) {
        it.units = units[1]
        it.units_full = units[0]
      }
      if (qName === 'MODE')
        it.states = {
          SAFE: { value: 0 },
          NOMINAL: { value: 1, color: 'GREEN' },
          FAULT: { value: 2, color: 'RED' },
        }
      if (qName === 'STATUS' && rand() < 0.5)
        it.states = { OFF: { value: 0 }, ON: { value: 1 } }
      if (dataType !== 'UINT' && rand() < 0.3)
        it.read_conversion = {
          class: 'OpenC3::PolynomialConversion',
          params: [rand() * 10 - 5, rand()],
        }
      if (units && rand() < 0.25) {
        it.limits = {
          enabled: true,
          persistence_setting: 1,
          DEFAULT: {
            red_low: -100,
            yellow_low: -50,
            yellow_high: 50,
            red_high: 100,
          },
        }
      }
      if (isCmd) {
        it.minimum = 0
        it.maximum = 2 ** Math.min(size, 31) - 1
        it.default = 0
      }
      items.push(it)
    }
    const pkt = {
      target_name: name,
      packet_name: pktName,
      endianness: 'BIG_ENDIAN',
      description: `${sub} ${isCmd ? 'command' : 'telemetry'} packet ${p}`,
      accessor: 'OpenC3::BinaryAccessor',
      accessor_args: [],
      config_name: 'stress',
      obfuscated_items: [],
      items,
    }
    if (isCmd && p % 10 === 0) {
      pkt.hazardous = true
      pkt.hazardous_description = 'Stress hazardous command'
    }
    ;(isCmd ? cmd : tlm).push(pkt)
  }
  return {
    cmd,
    tlm,
    target: {
      name,
      folder_name: name,
      ignored_parameters: [],
      ignored_items: [],
      id: `sha256-${name.toLowerCase()}-${packets}x${itemsPerPacket}`,
      updated_at: 1764633600000000000,
      plugin: 'stress-target-1.0.0.gem__20261201000000',
    },
  }
}
