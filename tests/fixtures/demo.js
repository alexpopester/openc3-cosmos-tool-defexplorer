/*
 * Hand-built fixtures shaped like COSMOS 7.6 Packet#as_json (what get_all_tlm /
 * get_all_cmds return), modelled on the COSMOS Demo plugin's INST target.
 *
 * These were written from the COSMOS source, not captured from a live
 * install. Replace / extend them with real captures (see README "Capturing
 * real API responses") and the unit tests will tell you if normalization
 * needs to change.
 */

const BIN = 'OpenC3::BinaryAccessor'

function packetBuilder(
  target,
  name,
  description,
  { endianness = 'BIG_ENDIAN', kind = 'tlm', ...flags } = {},
) {
  const items = []
  let nextBit = 0
  const pkt = {
    target_name: target,
    packet_name: name,
    endianness,
    description,
    accessor: BIN,
    accessor_args: [],
    config_name: 'a1b2c3d4e5f6',
    obfuscated_items: [],
    items,
    ...flags,
  }
  const api = {
    pkt,
    /** ITEM / PARAMETER at an explicit offset */
    at(itemName, bitOffset, bitSize, dataType, desc, extra = {}) {
      const it = {
        name: itemName,
        key: itemName,
        bit_offset: bitOffset,
        bit_size: bitSize,
        data_type: dataType,
        endianness: extra.endianness || endianness,
        overflow: extra.overflow || 'ERROR',
        overlap: !!extra.overlap,
        create_index: null,
        hidden: false,
        description: desc,
        required: !!extra.required,
        obfuscate: !!extra.obfuscate,
        limits: {},
      }
      if (extra.array_size !== undefined) it.array_size = extra.array_size
      if (extra.id_value !== undefined) it.id_value = extra.id_value
      if (kind === 'cmd' && dataType !== 'DERIVED') {
        if (extra.default !== undefined) it.default = extra.default
        if (extra.minimum !== undefined) {
          it.minimum = extra.minimum
          it.maximum = extra.maximum
        }
      }
      if (extra.format_string) it.format_string = extra.format_string
      if (extra.units) {
        it.units = extra.units[1]
        it.units_full = extra.units[0]
      }
      if (extra.states) {
        it.states = {}
        for (const [sn, sv] of Object.entries(extra.states)) {
          const st =
            typeof sv === 'object' &&
            sv !== null &&
            !Array.isArray(sv) &&
            'value' in sv
              ? sv
              : { value: sv }
          it.states[sn] = st
        }
        if (Object.values(it.states).some((s) => s.color))
          it.limits.enabled = false
      }
      if (extra.read_conversion) it.read_conversion = extra.read_conversion
      if (extra.write_conversion) it.write_conversion = extra.write_conversion
      if (extra.limits) Object.assign(it.limits, extra.limits)
      if (extra.meta) it.meta = extra.meta
      items.push(it)
      if (dataType !== 'DERIVED' && bitOffset >= 0) {
        const size = extra.array_size !== undefined ? extra.array_size : bitSize
        if (size > 0) nextBit = Math.max(nextBit, bitOffset + size)
      }
      return it
    },
    /** APPEND_ITEM / APPEND_PARAMETER */
    append(itemName, bitSize, dataType, desc, extra = {}) {
      return api.at(itemName, nextBit, bitSize, dataType, desc, extra)
    },
    derived(itemName, desc, readConversion, extra = {}) {
      return api.at(itemName, 0, 0, 'DERIVED', desc, {
        ...extra,
        read_conversion: readConversion,
      })
    },
  }
  return api
}

const poly = (...coeffs) => ({
  class: 'OpenC3::PolynomialConversion',
  params: coeffs,
})
const unixTime = () => ({
  class: 'OpenC3::UnixTimeConversion',
  converted_type: 'STRING',
  converted_bit_size: 280,
  params: ['TIMESEC', 'TIMEUS'],
})
const proc = (p, v) => ({
  class: 'OpenC3::ProcessorConversion',
  converted_type: 'FLOAT',
  converted_bit_size: 32,
  params: [p, v, 'FLOAT', 32],
})
const generic = (code, type, bits) => ({
  class: 'OpenC3::GenericConversion',
  converted_type: type,
  converted_bit_size: bits,
  params: [code, type, bits, null],
})

function ccsdsTlm(b, apid, pktid = 1) {
  b.append(
    'CCSDSVER',
    3,
    'UINT',
    'CCSDS packet version number (See CCSDS 133.0-B-1)',
    {
      limits: {
        enabled: true,
        persistence_setting: 1,
        DEFAULT: { change_type: 'STATIC', change_color: 'RED' },
      },
    },
  )
  b.append('CCSDSTYPE', 1, 'UINT', 'CCSDS packet type (command or telemetry)', {
    states: { TLM: 0, CMD: 1 },
  })
  b.append('CCSDSSHF', 1, 'UINT', 'CCSDS secondary header flag', {
    states: { FALSE: 0, TRUE: 1 },
  })
  b.append('CCSDSAPID', 11, 'UINT', 'CCSDS application process id', {
    id_value: apid,
  })
  b.append('CCSDSSEQFLAGS', 2, 'UINT', 'CCSDS sequence flags', {
    states: { FIRST: 1, CONT: 0, LAST: 2, NOGROUP: 3 },
  })
  b.append('CCSDSSEQCNT', 14, 'UINT', 'CCSDS packet sequence count', {
    overflow: 'TRUNCATE',
    limits: {
      enabled: true,
      persistence_setting: 1,
      DEFAULT: {
        change_type: 'SEQUENCE',
        change_color: 'RED',
        sequence_step: 1,
      },
    },
  })
  b.append('CCSDSLENGTH', 16, 'UINT', 'CCSDS packet data length')
  b.append(
    'TIMESEC',
    32,
    'UINT',
    'Seconds since epoch (January 1st, 1970, midnight)',
    {
      limits: {
        enabled: true,
        persistence_setting: 1,
        DEFAULT: { change_type: 'CHANGE', change_color: 'YELLOW' },
      },
    },
  )
  b.append('TIMEUS', 32, 'UINT', 'Microseconds of second')
  b.append(
    'PKTID',
    16,
    'UINT',
    'Packet id (The combination of CCSDS_APID and PACKET_ID identify the packet)',
    {
      id_value: pktid,
    },
  )
}

function ccsdsCmd(b, id) {
  b.at('CCSDSVER', 0, 3, 'UINT', 'CCSDS primary header version number', {
    minimum: 0,
    maximum: 0,
    default: 0,
  })
  b.at('CCSDSTYPE', 3, 1, 'UINT', 'CCSDS primary header packet type', {
    minimum: 1,
    maximum: 1,
    default: 1,
  })
  b.at('CCSDSSHF', 4, 1, 'UINT', 'CCSDS primary header secondary header flag', {
    minimum: 0,
    maximum: 0,
    default: 0,
  })
  b.at('CCSDSAPID', 5, 11, 'UINT', 'CCSDS primary header application id', {
    minimum: 0,
    maximum: 2047,
    default: id,
    id_value: id,
  })
  b.at('CCSDSSEQFLAGS', 16, 2, 'UINT', 'CCSDS primary header sequence flags', {
    minimum: 3,
    maximum: 3,
    default: 3,
  })
  b.at('CCSDSSEQCNT', 18, 14, 'UINT', 'CCSDS primary header sequence count', {
    minimum: 0,
    maximum: 16383,
    default: 0,
    overflow: 'TRUNCATE',
  })
  b.at('CCSDSLENGTH', 32, 16, 'UINT', 'CCSDS primary header packet length', {
    minimum: 0,
    maximum: 65535,
    default: 12,
  })
  b.at('PKTID', 48, 16, 'UINT', 'Packet id', {
    minimum: 0,
    maximum: 65535,
    default: id,
    id_value: id,
  })
}

const TEMP_POLY_W = poly(32768.885246, 327.86885)
const C = ['CELSIUS', 'C']

function instTlm(T) {
  const out = []
  let b = packetBuilder(
    T,
    'HEALTH_STATUS',
    `Health and status from the ${T} target`,
  )
  ccsdsTlm(b, 1)
  b.append('CMD_ACPT_CNT', 32, 'UINT', 'Command accept count')
  b.append('COLLECTS', 16, 'UINT', 'Number of collects')
  b.append('TEMP1', 16, 'UINT', 'Temperature #1', {
    read_conversion: poly(-100.0, 0.00305),
    write_conversion: TEMP_POLY_W,
    units: C,
    format_string: '%0.3f',
    limits: {
      enabled: true,
      persistence_setting: 1,
      response: '#<ExampleLimitsResponse:0x00007f3a2c1b2e48>',
      DEFAULT: {
        red_low: -80.0,
        yellow_low: -70.0,
        yellow_high: 60.0,
        red_high: 80.0,
        green_low: -20.0,
        green_high: 20.0,
      },
      TVAC: {
        red_low: -80.0,
        yellow_low: -30.0,
        yellow_high: 30.0,
        red_high: 80.0,
      },
    },
  })
  b.append('TEMP2', 32, 'FLOAT', 'Temperature #2', {
    read_conversion: poly(-100.0, 0.00305),
    write_conversion: TEMP_POLY_W,
    units: C,
    format_string: '%0.3f',
    limits: {
      enabled: true,
      persistence_setting: 1,
      DEFAULT: {
        red_low: -60.0,
        yellow_low: -60.0,
        yellow_high: 35.0,
        red_high: 35.0,
      },
      TVAC: {
        red_low: -60.0,
        yellow_low: 20.0,
        yellow_high: 35.0,
        red_high: 35.0,
      },
    },
  })
  b.append('TEMP3', 16, 'UINT', 'Temperature #3', {
    read_conversion: poly(-100.0, 0.00305),
    write_conversion: TEMP_POLY_W,
    units: C,
    format_string: '%0.3f',
    limits: {
      enabled: true,
      persistence_setting: 1,
      DEFAULT: {
        red_low: -25.0,
        yellow_low: -10.0,
        yellow_high: 50.0,
        red_high: 55.0,
      },
      TVAC: {
        red_low: -15.0,
        yellow_low: -10.0,
        yellow_high: 20.0,
        red_high: 30.0,
      },
    },
  })
  b.append('TEMP4', 16, 'UINT', 'Temperature #4', {
    read_conversion: poly(-100.0, 0.00305),
    write_conversion: TEMP_POLY_W,
    units: C,
    format_string: '%0.3f',
    limits: {
      enabled: true,
      persistence_setting: 1,
      DEFAULT: {
        red_low: -80.0,
        yellow_low: -70.0,
        yellow_high: 60.0,
        red_high: 80.0,
      },
    },
  })
  b.append('ARY', 8, 'UINT', 'Array data', {
    array_size: 80,
    units: ['VOLTS', 'V'],
  })
  b.append('DURATION', 32, 'FLOAT', 'Most recent collect duration')
  b.append('COLLECT_TYPE', 16, 'UINT', 'Most recent collect type', {
    states: { NORMAL: 0, SPECIAL: 1, ERROR: 'ANY' },
  })
  b.append('ARY2', 64, 'FLOAT', 'Double array', { array_size: 640, units: C })
  b.append('ASCIICMD', 2048, 'STRING', 'Most recent ASCIICMD string', {
    states: {
      NOOP: 'NOOP',
      'FIRE LASER': 'FIRE LASER',
      'ARM LASER': 'ARM LASER',
    },
  })
  b.append('GROUND1STATUS', 8, 'UINT', 'Ground station #1 status', {
    states: {
      CONNECTED: { value: 1, color: 'GREEN' },
      UNAVAILABLE: { value: 0, color: 'YELLOW' },
    },
  })
  b.append('GROUND2STATUS', 8, 'UINT', 'Ground station #2 status', {
    states: {
      CONNECTED: { value: 1, color: 'GREEN' },
      UNAVAILABLE: { value: 0, color: 'YELLOW' },
    },
  })
  b.append('BLOCKTEST', 80, 'BLOCK', 'Block data')
  b.append('BRACKET[0]', 8, 'UINT', 'Regular item with brackets in the name', {
    limits: {
      enabled: true,
      persistence_setting: 1,
      DEFAULT: { red_low: -1, yellow_low: -1, yellow_high: 200, red_high: 250 },
    },
  })
  b.derived('PACKET_TIME', 'Ruby time based on TIMESEC and TIMEUS', unixTime())
  b.derived(
    'TEMP1HIGH',
    'High-water mark for TEMP1',
    proc('TEMP1WATER', 'HIGH_WATER'),
  )
  b.derived(
    'TEMP1LOW',
    'Low-water mark for TEMP1',
    proc('TEMP1WATER', 'LOW_WATER'),
  )
  b.derived(
    'TEMP1MAX',
    'Maximum of most recent 100 samples for TEMP1',
    proc('TEMP1STAT', 'MAX'),
  )
  b.derived(
    'TEMP1MIN',
    'Minimum of most recent 100 samples for TEMP1',
    proc('TEMP1STAT', 'MIN'),
  )
  b.derived(
    'TEMP1MEAN',
    'Mean of most recent 100 samples for TEMP1',
    proc('TEMP1STAT', 'MEAN'),
  )
  b.derived(
    'TEMP1STDDEV',
    'Stddev of most recent 100 samples for TEMP1',
    proc('TEMP1STAT', 'STDDEV'),
  )
  b.derived(
    'TEMP1_MICRO',
    null,
    generic("packet.read('TEMP1') / 1_000_000\n", 'FLOAT', 32),
  )
  b.derived(
    'TEMP1_MEGA',
    null,
    generic("packet.read('TEMP1') * 1_000_000\n", 'FLOAT', 32),
  )
  b.derived('ZERO', null, generic('0\n', 'INT', 16), {
    limits: {
      enabled: true,
      persistence_setting: 1,
      DEFAULT: {
        red_low: -20,
        yellow_low: -10,
        yellow_high: 10,
        red_high: 20,
        green_low: -5,
        green_high: 5,
      },
    },
  })
  b.pkt.processors = [
    {
      name: 'TEMP1STAT',
      class: 'OpenC3::StatisticsProcessor',
      params: ['TEMP1', 100, 'CONVERTED'],
    },
    {
      name: 'TEMP1WATER',
      class: 'OpenC3::WatermarkProcessor',
      params: ['TEMP1', 'CONVERTED'],
    },
  ]
  out.push(b.pkt)

  b = packetBuilder(T, 'ADCS', 'Position and attitude data', {
    meta: { TYPE: ['struct adcs'] },
  })
  ccsdsTlm(b, 2)
  const m = ['METERS', 'M']
  const mps = ['METERS_PER_SECOND', 'MPS']
  b.at('POSX', 128, 32, 'FLOAT', 'Position X', { units: m })
  b.at('POSY', 160, 32, 'FLOAT', 'Position Y', { units: m })
  b.at('POSZ', 192, 32, 'FLOAT', 'Position Z', { units: m })
  b.at('VELX', 224, 32, 'FLOAT', 'Velocity X', { units: mps })
  b.at('VELY', 256, 32, 'FLOAT', 'Velocity Y', { units: mps })
  b.at('VELZ', 288, 32, 'FLOAT', 'Velocity Z', { units: mps })
  for (const [i, off] of [
    [1, 320],
    [2, 352],
    [3, 384],
    [4, 416],
  ])
    b.at(`Q${i}`, off, 32, 'FLOAT', `Quaternion param ${i}`, {
      format_string: '%0.6f',
      meta: { TYPE: ['float32'] },
    })
  b.at('BIASX', 448, 32, 'FLOAT', 'Body X rate bias', {
    format_string: '%0.6f',
  })
  b.at('BIASY', 480, 32, 'FLOAT', 'Body Y rate bias', {
    format_string: '%0.6f',
  })
  b.at('BIASZ', 512, 32, 'FLOAT', 'Body Z rate bias', {
    format_string: '%0.6f',
  })
  for (let i = 1; i <= 5; i++)
    b.append(`STAR${i}ID`, 16, 'UINT', `Star ${i} id`)
  b.at('POSPROGRESS', 624, 32, 'FLOAT', 'Position file progress', {
    format_string: '%0.2f',
  })
  b.at('ATTPROGRESS', 656, 32, 'FLOAT', 'Attitude file progress', {
    format_string: '%0.2f',
  })
  b.derived('PACKET_TIME', 'Ruby time based on TIMESEC and TIMEUS', unixTime())
  out.push(b.pkt)

  b = packetBuilder(T, 'PARAMS', 'Params set by SETPARAMS command')
  ccsdsTlm(b, 3)
  for (let i = 1; i <= 5; i++)
    b.append(`VALUE${i}`, 16, 'UINT', `Value ${i} setting`, {
      states: {
        GOOD: { value: 0, color: 'GREEN' },
        BAD: { value: 1, color: 'RED' },
      },
    })
  b.append('IP_ADDRESS', 32, 'UINT', 'Encoded IP Address')
  b.append('P_2.2,2', 64, 'INT', 'Test weird characters')
  b.append('P-3+3=3', 64, 'INT', 'Test weird characters')
  b.append('P4!@#$%^&*?', 64, 'UINT', 'Test weird characters')
  b.append('P</5|\\>', 64, 'UINT', 'Test weird characters')
  b.append('P(:6;)', 64, 'UINT', 'Test weird characters')
  b.derived('PACKET_TIME', 'Ruby time based on TIMESEC and TIMEUS', unixTime())
  out.push(b.pkt)

  // COSMOS allows dots in names; the Demo's INST2 has this packet
  if (T === 'INST2') {
    b = packetBuilder(T, 'PARAMS.PKT', 'Params with a dot in the name')
    ccsdsTlm(b, 13)
    b.append('VALUE1', 16, 'UINT', 'Value 1 setting')
    out.push(b.pkt)
  }

  b = packetBuilder(T, 'IMAGE', 'Packet with image data')
  ccsdsTlm(b, 4)
  b.append('BLOCK', 8000, 'BLOCK', 'Raw Data')
  b.append('IMAGE', 0, 'BLOCK', 'Image Data')
  b.at('BYTES', 128, 32, 'UINT', 'First bytes', {
    format_string: '0x%08x',
    overlap: true,
  })
  b.derived('PACKET_TIME', 'Ruby time based on TIMESEC and TIMEUS', unixTime())
  out.push(b.pkt)

  b = packetBuilder(T, 'MECH', 'Mechanism status ©®')
  ccsdsTlm(b, 5)
  b.append('EXTRA', 32, 'FLOAT', 'Extra item to be deleted')
  for (let i = 1; i <= 5; i++)
    b.append(`SLRPNL${i}`, 32, 'FLOAT', `Solar panel ${i} angle`, {
      units: ['DEGREES', 'DEG'],
    })
  b.append('CURRENT', 32, 'FLOAT', 'Device current', {
    units: ['micro Ampères', 'µA'],
  })
  b.append('STRING', 0, 'STRING', 'String')
  b.derived('PACKET_TIME', 'Ruby time based on TIMESEC and TIMEUS', unixTime())
  out.push(b.pkt)

  b = packetBuilder(T, 'HIDDEN', 'Hidden packet', { hidden: true })
  ccsdsTlm(b, 6)
  b.append('COUNT', 32, 'UINT', 'Count of hidden commands')
  out.push(b.pkt)

  return out
}

function instCmds(T) {
  const out = []
  const cmd = (name, desc, id, flags = {}) => {
    const b = packetBuilder(T, name, desc, {
      kind: 'cmd',
      validator: 'InstCmdValidator',
      ...flags,
    })
    ccsdsCmd(b, id)
    return b
  }
  let b = cmd('COLLECT', `Starts a collect on the ${T} target`, 1, {
    related_items: [
      [T, 'HEALTH_STATUS', 'COLLECTS'],
      [T, 'HEALTH_STATUS', 'DURATION'],
      [T, 'HEALTH_STATUS', 'COLLECT_TYPE'],
    ],
  })
  b.at(
    'TYPE',
    64,
    16,
    'UINT',
    'Collect type which can be normal or special. Note the special collects are hazarous and require user confirmation.',
    {
      minimum: 0,
      maximum: 65535,
      default: 0,
      required: true,
      states: { NORMAL: 0, SPECIAL: { value: 1, hazardous: '' } },
    },
  )
  b.at('DURATION', 80, 32, 'FLOAT', 'Collect duration', {
    minimum: 0.0,
    maximum: 10.0,
    default: 1.0,
  })
  b.at('OPCODE', 112, 8, 'UINT', 'Collect opcode', {
    minimum: 0,
    maximum: 255,
    default: 171,
    format_string: '0x%0X',
  })
  b.at('TEMP', 120, 32, 'FLOAT', 'Collect temperature', {
    minimum: 0.0,
    maximum: 25.0,
    default: 0.0,
    units: ['Celsius', 'C'],
  })
  out.push(b.pkt)

  out.push(cmd('ABORT', `Aborts a collect on the ${T} instrument`, 2).pkt)
  out.push(
    cmd('CLEAR', `Clears counters on the ${T} instrument`, 3, {
      hazardous: true,
      hazardous_description: 'Clearing counters may lose valuable information.',
    }).pkt,
  )

  b = cmd('SETPARAMS', 'Sets numbered parameters', 4, { screen: [T, 'PARAMS'] })
  for (let i = 1; i <= 5; i++)
    b.append(`VALUE${i}`, 16, 'UINT', `Value ${i} setting`, {
      minimum: 0,
      maximum: 5,
      default: 1,
      endianness: 'LITTLE_ENDIAN',
      ...(i === 5 ? { write_conversion: poly(0, 2) } : {}),
    })
  b.append('BIGINT', 64, 'UINT', 'UINT 64 parameter', {
    minimum: 0,
    maximum: 18446744073709551615n,
    default: 0,
  })
  out.push(b.pkt)

  b = cmd('ASCIICMD', 'Enumerated ASCII command', 5)
  b.append('STRING', 2048, 'STRING', 'Enumerated string parameter', {
    default: 'NOOP',
    states: {
      'ARM LASER': {
        value: 'ARM LASER',
        hazardous: 'Arming the laser poses an eye safety hazard.',
      },
      'FIRE LASER': {
        value: 'FIRE LASER',
        hazardous: 'WARNING Laser will be fired!',
      },
      NOOP: { value: 'NOOP', messages_disabled: true },
    },
  })
  b.append('BINARY', 32, 'BLOCK', 'Binary string', {
    default: { json_class: 'String', raw: [222, 173, 190, 239] },
  })
  b.append('ASCII', 80, 'STRING', 'ASCII string', { default: '0xDEADBEEF' })
  out.push(b.pkt)

  b = cmd('FLTCMD', 'Command with float parameters', 6)
  b.at('FLOAT32', 64, 32, 'FLOAT', 'Float32 parameter', {
    minimum: -3.4028234663852886e38,
    maximum: 3.4028234663852886e38,
    default: 0.0,
  })
  b.at('FLOAT64', 96, 64, 'FLOAT', 'Float64 parameter', {
    minimum: -1.7976931348623157e308,
    maximum: 1.7976931348623157e308,
    default: 0.0,
  })
  out.push(b.pkt)

  b = cmd('ARYCMD', 'Command with array parameter', 7)
  b.at('ARRAY', 64, 32, 'UINT', 'Array parameter', {
    array_size: -8,
    default: [],
  })
  b.at('CRC', -8, 8, 'UINT', 'CRC', { minimum: 0, maximum: 255, default: 0 })
  out.push(b.pkt)

  out.push(
    cmd('SLRPNLDEPLOY', 'Deploy solar array panels', 8, { restricted: true })
      .pkt,
  )

  b = cmd('MEMLOAD', 'Load memory', 10, { messages_disabled: true })
  b.append('DATA', 80, 'BLOCK', 'Block of data', { default: '' })
  out.push(b.pkt)

  b = cmd('QUIET', 'Enable/disable no out of limits in the demo', 11)
  b.append('STATE', 8, 'UINT', '', {
    minimum: 0,
    maximum: 1,
    default: 1,
    states: { FALSE: 0, TRUE: 1 },
  })
  out.push(b.pkt)

  b = cmd('TIME_OFFSET', 'Subtract the packet time by the given seconds', 12)
  b.append('SECONDS', 32, 'UINT', 'Seconds to subtract from packet time', {
    minimum: 0,
    maximum: 4294967295,
    default: 0,
  })
  b.append('IP_ADDRESS', 32, 'UINT', 'IP address', {
    minimum: 0,
    maximum: 4294967295,
    default: '127.0.0.1',
    write_conversion: {
      class: 'OpenC3::IpWriteConversion',
      converted_type: 'STRING',
      converted_bit_size: 120,
    },
  })
  out.push(b.pkt)

  b = cmd('HIDDEN', 'Hidden command to bump the hidden packet', 13, {
    hidden: true,
  })
  b.append('COUNT', 32, 'UINT', 'Count to set', {
    minimum: 0,
    maximum: 4294967295,
    default: 0,
  })
  out.push(b.pkt)

  b = packetBuilder(T, 'SET_PASSWORD', 'Set Password Command', { kind: 'cmd' })
  b.append(
    'USERNAME',
    256,
    'STRING',
    'Username for the account being changed',
    { required: true },
  )
  b.append('PASSWORD_STR', 256, 'STRING', 'password string', {
    default: 'password string',
    obfuscate: true,
  })
  b.pkt.obfuscated_items = ['PASSWORD_STR']
  out.push(b.pkt)

  return out
}

function exampleTarget() {
  const T = 'EXAMPLE'
  const tlm = []
  let b = packetBuilder(T, 'STATUS', 'Status from the example target')
  b.append('LENGTH', 32, 'UINT', 'Packet length')
  b.append('ID', 16, 'INT', 'Packet id', { id_value: 1 })
  b.append('STRING', 0, 'STRING', 'String', { format_string: '%s' })
  tlm.push(b.pkt)
  const cmds = []
  b = packetBuilder(T, 'START', 'Starts something', { kind: 'cmd' })
  b.append('LENGTH', 32, 'UINT', 'Packet length', {
    minimum: 0,
    maximum: 4294967295,
    default: 0,
  })
  b.append('ID', 16, 'INT', 'Packet id', {
    minimum: -32768,
    maximum: 32767,
    default: 1,
    id_value: 1,
  })
  b.append('VALUE', 32, 'FLOAT', 'Value', {
    minimum: 0,
    maximum: 10.5,
    default: 2.5,
  })
  b.append('BIGINT', 32, 'UINT', 'Big integer', {
    minimum: 0,
    maximum: 4294967295,
    default: 0,
  })
  b.append('LABEL', 0, 'STRING', 'The label to apply', { default: "COSMOS's" })
  cmds.push(b.pkt)
  b = packetBuilder(T, 'BATTERY', 'Power subsystem battery data')
  b.append('BATT_VOLTAGE', 16, 'UINT', 'Battery voltage', {
    read_conversion: {
      class: 'OpenC3::SegmentedPolynomialConversion',
      params: [
        [0, [0, 0.001]],
        [10000, [5, 0.002, 0.0000001]],
      ],
    },
    units: ['VOLTS', 'V'],
    limits: {
      enabled: true,
      persistence_setting: 3,
      DEFAULT: { red_low: 24, yellow_low: 26, yellow_high: 32, red_high: 34 },
    },
  })
  b.append('BATT_CURRENT', 16, 'INT', 'Battery current draw', {
    units: ['AMPS', 'A'],
  })
  b.append('BUS_TEMP', 16, 'INT', 'Power bus temperature', { units: C })
  tlm.push(b.pkt)
  return { cmd: cmds, tlm }
}

/** {TARGET: {cmd: [...], tlm: [...], target: get_target() hash}} */
export function demoTargets() {
  const mk = (name, data, extra = {}) => ({
    ...data,
    target: {
      name,
      folder_name: name,
      requires: [],
      ignored_parameters: [
        'CCSDSVER',
        'CCSDSTYPE',
        'CCSDSSHF',
        'CCSDSAPID',
        'CCSDSSEQFLAGS',
        'CCSDSSEQCNT',
        'CCSDSLENGTH',
        'PKTID',
      ],
      ignored_items: [
        'CCSDSVER',
        'CCSDSTYPE',
        'CCSDSSHF',
        'CCSDSAPID',
        'CCSDSSEQFLAGS',
        'CCSDSSEQCNT',
        'CCSDSLENGTH',
        'RECEIVED_COUNT',
        'RECEIVED_TIMESECONDS',
        'RECEIVED_TIMEFORMATTED',
      ],
      limits_groups: [],
      cmd_tlm_files: [],
      id: `sha256-${name.toLowerCase()}-v1`,
      updated_at: 1764633600000000000,
      plugin: 'openc3-cosmos-demo-7.6.0.gem__20261201000000',
      ...extra,
    },
  })
  return {
    INST: mk('INST', { cmd: instCmds('INST'), tlm: instTlm('INST') }),
    INST2: mk(
      'INST2',
      { cmd: instCmds('INST2'), tlm: instTlm('INST2') },
      { language: 'python' },
    ),
    EXAMPLE: mk('EXAMPLE', exampleTarget(), {
      ignored_parameters: ['LENGTH', 'ID'],
      ignored_items: [],
    }),
  }
}
