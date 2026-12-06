#!/usr/bin/env node
/*
 * Generates a COSMOS plugin with one big, deliberately awkward target, QUIRKS,
 * for testing Definition Explorer against a real COSMOS: about 626 packets and
 * 65,600 items, plus hand-written edge cases (items out of bit order, overlaps,
 * offsets from the end, derived items anywhere, VARIABLE_BIT_SIZE, ±Infinity
 * limits, 64-bit defaults, 300 states, JSON keys, names like P</5|\>).
 *
 *   nix develop -c node tests/quirks/gen_quirks.mjs quirks-plugin [bulkTlm=400] [bulkCmd=200]
 *   cd quirks-plugin
 *   /path/to/cosmos/openc3.sh cli rake build       # openc3-cosmos-quirks-1.0.0.gem
 *   /path/to/cosmos/openc3.sh cli load openc3-cosmos-quirks-1.0.0.gem
 *
 * `openc3.sh cli` only mounts the current directory, so run it from inside the
 * output directory. Every definition here is accepted by the COSMOS 7.4.1
 * parser. tests/quirks/capture.rb records what the API returns for it.
 */
import { mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'

const [out, nTlm = '400', nCmd = '200'] = process.argv.slice(2)
rmSync(out, { recursive: true, force: true })
const T = 'QUIRKS'
const tdir = join(out, 'targets', T)
mkdirSync(join(tdir, 'cmd_tlm'), { recursive: true })
mkdirSync(join(tdir, 'lib'), { recursive: true })

// Deterministic PRNG
let seed = 12345
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff
const pick = (a) => a[Math.floor(rnd() * a.length)]
const shuffle = (a) => {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

writeFileSync(join(out, 'plugin.txt'), `TARGET ${T} ${T}\n`)
writeFileSync(
  join(out, 'openc3-cosmos-quirks.gemspec'),
  `Gem::Specification.new do |s|
  s.name = 'openc3-cosmos-quirks'
  s.summary = 'Awkward definitions for testing'
  s.description = 'QUIRKS target: large and awkward command and telemetry definitions'
  s.version = '1.0.0'
  s.authors = ['test']
  s.licenses = ['MIT']
  s.files = Dir.glob("{targets,lib,tools,microservices}/**/*") + %w(plugin.txt)
end
`,
)
// So `openc3.sh cli rake build` builds it with COSMOS's own RubyGems
writeFileSync(
  join(out, 'Rakefile'),
  "task :build do\n  sh 'gem build openc3-cosmos-quirks.gemspec'\nend\n",
)
writeFileSync(
  join(tdir, 'target.txt'),
  `LANGUAGE ruby
IGNORE_PARAMETER CCSDSVER
IGNORE_PARAMETER CCSDSTYPE
IGNORE_ITEM CCSDSVER
IGNORE_ITEM RECEIVED_COUNT
`,
)
writeFileSync(
  join(tdir, 'lib', 'quirks_limits_response.rb'),
  `require 'openc3/packets/limits_response'
class QuirksLimitsResponse < OpenC3::LimitsResponse
  def call(packet, item, old_limits_state)
  end
end
`,
)

// ---------------------------------------------------------------- hand-made quirks
const quirksTlm = String.raw`
TELEMETRY QUIRKS ORDERING BIG_ENDIAN "Items defined deliberately out of bit order"
  ITEM DERIVED_FIRST 0 0 DERIVED "Derived item defined before anything else"
    GENERIC_READ_CONVERSION_START FLOAT 32
      packet.read('C_AT_64') * 2.0
    GENERIC_READ_CONVERSION_END
  ITEM C_AT_64 64 16 UINT "Defined first, lives at bit 64"
  ITEM A_AT_0 0 16 UINT "Defined second, lives at bit 0"
  ITEM B_AT_32 32 16 UINT "Defined third, lives at bit 32"
  ITEM MIDDLE_DERIVED 0 0 DERIVED "Derived item defined in the middle"
    GENERIC_READ_CONVERSION_START UINT 32
      packet.read('A_AT_0') + 1
    GENERIC_READ_CONVERSION_END
  ITEM WORD_AT_16 16 16 UINT "16-bit word"
  ITEM BIT_15_OF_WORD 16 1 UINT "MSB of WORD_AT_16"
    OVERLAP
  ITEM BIT_0_OF_WORD 31 1 UINT "LSB of WORD_AT_16"
    OVERLAP
  ITEM NIBBLE_MID 20 4 UINT "Middle nibble of WORD_AT_16"
    OVERLAP
  ITEM SAME_OFFSET_WIDE 48 16 UINT "Same offset as SAME_OFFSET_NARROW, defined first"
  ITEM SAME_OFFSET_NARROW 48 8 UINT "Same offset as SAME_OFFSET_WIDE, defined second"
    OVERLAP
  ITEM TAIL_MINUS_32 -32 32 UINT "Last 4 bytes (negative offset)"
  ITEM TAIL_MINUS_64 -64 32 UINT "4 bytes before the last 4 (negative offset)"
  ITEM FILL_TO_TAIL 80 -64 BLOCK "Fills from bit 80 to 64 bits from the end"
  ITEM LAST_DERIVED 0 0 DERIVED "Derived item defined last"
    GENERIC_READ_CONVERSION_START STRING 64
      'x'
    GENERIC_READ_CONVERSION_END

TELEMETRY QUIRKS REVERSED BIG_ENDIAN "Every item defined in reverse bit order"
  ITEM R10 160 16 UINT
  ITEM R9 144 16 UINT
  ITEM R8 128 16 UINT
  ITEM R7 112 16 UINT
  ITEM R6 96 16 UINT
  ITEM R5 80 16 UINT
  ITEM R4 64 16 UINT
  ITEM R3 48 16 UINT
  ITEM R2 32 16 UINT
  ITEM R1 16 16 UINT
  ITEM R0 0 16 UINT

TELEMETRY QUIRKS VARSIZE BIG_ENDIAN "Variable bit size items"
  APPEND_ITEM LEN1 16 UINT "Length of DATA1 in bytes"
  APPEND_ITEM DATA1 0 BLOCK "Variable-length block"
    VARIABLE_BIT_SIZE LEN1
  APPEND_ITEM AFTER_DATA1 16 UINT "Comes after a variable item"
  APPEND_ITEM LEN2 8 UINT "Length of STR2"
  APPEND_ITEM STR2 0 STRING "Variable string"
    VARIABLE_BIT_SIZE LEN2 8 0
  APPEND_ITEM ARR_LEN 32 UINT "Length of ARR in bytes"
  APPEND_ARRAY_ITEM ARR 8 UINT 0 "Variable array"
    VARIABLE_BIT_SIZE ARR_LEN
  APPEND_ITEM CRC 32 UINT "CRC after all the variable parts"
    FORMAT_STRING "0x%08X"

TELEMETRY QUIRKS ARRAYS LITTLE_ENDIAN "Arrays, strings, blocks, little endian"
  APPEND_ARRAY_ITEM U8_ARR 8 UINT 80 "Ten bytes"
  APPEND_ARRAY_ITEM F64_ARR 64 FLOAT 256 "Four doubles"
    UNITS Volts V
  APPEND_ITEM STR 64 STRING "Fixed string"
  APPEND_ITEM BLK 32 BLOCK "Fixed block"
  APPEND_ITEM LE_U16 16 UINT "16 bits little endian"
  APPEND_ITEM BE_U16 16 UINT "16 bits big endian in a little endian packet" BIG_ENDIAN
  APPEND_ITEM SIGNED 16 INT "Signed"
    OVERFLOW TRUNCATE
  APPEND_ITEM BIG_U64 64 UINT "64-bit unsigned"
  APPEND_ITEM BIG_I64 64 INT "64-bit signed"
  APPEND_ITEM F32 32 FLOAT
  APPEND_ARRAY_ITEM REST 16 UINT 0 "Array filling the rest of the packet"

TELEMETRY QUIRKS CONVERSIONS BIG_ENDIAN "Every kind of conversion"
  APPEND_ITEM POLY 16 UINT "Polynomial with 5 coefficients"
    POLY_READ_CONVERSION 1.5 -2.25e-3 3.0e-7 0 -1e-12
    UNITS Celsius °C
    FORMAT_STRING "%0.3f"
  APPEND_ITEM SEGPOLY 16 UINT "Segmented polynomial"
    SEG_POLY_READ_CONVERSION 0 0 1
    SEG_POLY_READ_CONVERSION 100 10 2 0.5
    SEG_POLY_READ_CONVERSION 1000 -5 3
  APPEND_ITEM GENERIC 16 UINT "Multi-line generic conversion"
    GENERIC_READ_CONVERSION_START FLOAT 64
      v = value.to_f
      # comment inside a conversion with 'quotes' and "double quotes" | pipes
      v > 100 ? v / 2.0 : v * 2.0
    GENERIC_READ_CONVERSION_END
  APPEND_ITEM TIMESEC 32 UINT "Seconds"
  APPEND_ITEM TIMEUS 32 UINT "Microseconds"
    UNITS microseconds µs
  ITEM UNIX_TIME 0 0 DERIVED "Unix time from TIMESEC and TIMEUS"
    READ_CONVERSION unix_time_conversion.rb TIMESEC TIMEUS
  ITEM UNIX_TIME_FMT 0 0 DERIVED "Formatted unix time"
    READ_CONVERSION unix_time_formatted_conversion.rb TIMESEC TIMEUS
  ITEM REVERSED_BITS 0 0 DERIVED "Bit reverse conversion on a derived item"
    READ_CONVERSION bit_reverse_conversion.rb UINT 16
  APPEND_ITEM STATES_AND_CONV 8 UINT "Item with states AND a conversion"
    POLY_READ_CONVERSION 0 1
    STATE OFF 0 GREEN
    STATE ON 1 RED
    STATE "WITH SPACE" 2 YELLOW
    STATE "quote's" 3
  PROCESSOR WATERMARK watermark_processor.rb POLY
  ITEM POLY_HIGH_WATER 0 0 DERIVED "From a processor"
    READ_CONVERSION processor_conversion.rb WATERMARK HIGH_WATER
  ITEM POLY_LOW_WATER 0 0 DERIVED "From a processor"
    READ_CONVERSION processor_conversion.rb WATERMARK LOW_WATER

TELEMETRY QUIRKS LIMITS BIG_ENDIAN "Limits sets, persistence, response, disabled"
  APPEND_ITEM TEMP1 16 INT "Temp with DEFAULT and TVAC sets"
    LIMITS DEFAULT 3 ENABLED -80.0 -70.0 60.0 80.0 -20.0 20.0
    LIMITS TVAC 3 ENABLED -80.0 -30.0 30.0 80.0
    LIMITS ZZZ_LAST 1 ENABLED -1 0 1 2
    LIMITS AAA_FIRST 1 ENABLED -10 -5 5 10
    LIMITS_RESPONSE quirks_limits_response.rb
  APPEND_ITEM TEMP2 16 INT "Disabled limits"
    LIMITS DEFAULT 1 DISABLED -10 -5 5 10
  APPEND_ITEM TEMP3 32 FLOAT "Huge and tiny limits"
    LIMITS DEFAULT 1 ENABLED -1e30 -1e-30 1e-30 1e30
  APPEND_ITEM TEMP4 32 FLOAT "Limits and a polynomial"
    POLY_READ_CONVERSION 10 0.5
    LIMITS DEFAULT 5 ENABLED 0 10 90 100
    UNITS Kelvin K

TELEMETRY QUIRKS TEXT BIG_ENDIAN "Descriptions with “curly quotes”, en–dash, Ω, µs, °C, <b>HTML</b> & ampersands"
  APPEND_ITEM UNICODE 16 UINT "Ohms Ω, micro µ, degree °, em — dash, emoji ✓"
    UNITS Ohms Ω
  APPEND_ITEM HTMLISH 16 UINT "<script>alert('x')</script> <img src=x onerror=alert(1)>"
  APPEND_ITEM BACKSLASH 16 UINT "C:\path\to\file and \n literal"
  APPEND_ITEM PIPES 16 UINT "a | b || c ${'$'}{x} %s %d {{mustache}}"
  APPEND_ITEM EMPTY_DESC 16 UINT ""
  APPEND_ITEM NO_DESC 16 UINT
  APPEND_ITEM LONG_DESC 16 UINT "${'Very long description '.repeat(40)}"
  APPEND_ITEM "ITEM.WITH.DOTS" 16 UINT "Dots in the name"
  APPEND_ITEM "ITEM-WITH-DASH" 16 UINT "Dash in the name"
  APPEND_ITEM "ITEM/SLASH" 16 UINT "Slash in the name"
  APPEND_ITEM "ITEM|PIPE" 16 UINT "Pipe in the name"
  APPEND_ITEM "P</5|\>" 16 UINT "Every awkward URL character"
  APPEND_ITEM "ITEM%20PCT" 16 UINT "Percent-encoded-looking name"
  APPEND_ITEM "ITEM?Q=1&R" 16 UINT "Query string in the name"
  APPEND_ITEM lowercase_item 16 UINT "Defined lowercase"
  APPEND_ITEM 123_LEADING_DIGIT 16 UINT "Starts with a digit"
  APPEND_ITEM META_ITEM 16 UINT "Has META"
    META TYPE "sensor"
    META LIST 1 2 3
  APPEND_ITEM OBFUSCATED 32 STRING "Obfuscated"
    OBFUSCATE

TELEMETRY QUIRKS "PKT.WITH.DOTS" BIG_ENDIAN "Packet name with dots"
  APPEND_ITEM A 8 UINT

TELEMETRY QUIRKS "PKT/SLASH|PIPE" BIG_ENDIAN "Packet name with slash and pipe"
  APPEND_ITEM A 8 UINT

TELEMETRY QUIRKS HIDDEN_PKT BIG_ENDIAN "Hidden packet"
  HIDDEN
  APPEND_ITEM A 8 UINT
  APPEND_ITEM HIDDEN_ITEM 8 UINT "Hidden item"
    HIDDEN

TELEMETRY QUIRKS IDS BIG_ENDIAN "ID items, ALLOW_SHORT, IGNORE_OVERLAP"
  ALLOW_SHORT
  IGNORE_OVERLAP
  APPEND_ID_ITEM PKTID 16 UINT 42 "Packet ID"
  APPEND_ID_ITEM SUBID 8 UINT 7 "Sub ID"
  ITEM OVERLAPS_ID 8 16 UINT "Overlaps the IDs without OVERLAP keyword"
  APPEND_ITEM CCSDSVER 8 UINT "Ignored by target.txt"

TELEMETRY QUIRKS JSONPKT BIG_ENDIAN "JSON accessor with keys"
  ACCESSOR JsonAccessor
  APPEND_ITEM FOO 0 INT "From $.foo"
    KEY $.foo
  APPEND_ITEM BAR_BAZ 0 STRING "From $.bar.baz"
    KEY $.bar.baz
  APPEND_ITEM ARR0 64 FLOAT "From $.arr[0]"
    KEY $.arr[0]

TELEMETRY QUIRKS VIRTUALPKT BIG_ENDIAN "Virtual packet"
  VIRTUAL
  APPEND_ITEM A 8 UINT

TELEMETRY QUIRKS DELETES BIG_ENDIAN "Items deleted and redefined later"
  APPEND_ITEM KEEP1 16 UINT
  APPEND_ITEM GONE 16 UINT "Deleted below"
  APPEND_ITEM KEEP2 16 UINT
  APPEND_ITEM REDEFINED 16 UINT "Will be replaced by a later definition"
  DELETE_ITEM GONE
  ITEM REDEFINED 0 8 UINT "Redefined at offset 0 with the same name"
    OVERLAP

TELEMETRY QUIRKS MANYSTATES BIG_ENDIAN "One item with 300 states"
  APPEND_ITEM MODE 16 UINT "Lots of states"
${Array.from({ length: 300 }, (_, i) => `    STATE MODE_${String(i).padStart(3, '0')} ${i}${i % 7 === 0 ? ' RED' : i % 5 === 0 ? ' YELLOW' : ''}`).join('\n')}
`

const quirksCmd = String.raw`
COMMAND QUIRKS NOOP BIG_ENDIAN "No parameters at all"

COMMAND QUIRKS CCSDS_CMD BIG_ENDIAN "Command with a CCSDS header, ID parameter and ignored parameters"
  PARAMETER CCSDSVER 0 3 UINT 0 0 0 "Ignored by target.txt"
  PARAMETER CCSDSTYPE 3 1 UINT 1 1 1 "Ignored by target.txt"
  ID_PARAMETER PKTID 4 12 UINT MIN MAX 99 "ID"
  PARAMETER LENGTH 16 16 UINT MIN MAX 0
  APPEND_PARAMETER VALUE 32 FLOAT MIN_FLOAT32 MAX_FLOAT32 1.5 "A value"
    POLY_WRITE_CONVERSION 0 2
    UNITS Volts V

COMMAND QUIRKS HAZARD BIG_ENDIAN "Hazardous command"
  HAZARDOUS "This will fire the thruster – are you sure?"
  APPEND_PARAMETER DURATION 32 FLOAT 0 POS_INFINITY 1.0 "Seconds"
    REQUIRED
  APPEND_PARAMETER MODE 8 UINT 0 3 0 "Mode with hazardous states"
    STATE SAFE 0
    STATE ARMED 1 DISABLE_MESSAGES
    STATE FIRE 2 HAZARDOUS "Really fires"
    STATE "EMPTY HAZARD" 3 HAZARDOUS

COMMAND QUIRKS LIMITS_MINMAX BIG_ENDIAN "Extreme minimums, maximums and defaults"
  APPEND_PARAMETER U64 64 UINT MIN_UINT64 MAX_UINT64 18446744073709551615 "Max uint64 default"
  APPEND_PARAMETER I64 64 INT MIN_INT64 MAX_INT64 -9223372036854775808 "Min int64 default"
  APPEND_PARAMETER F64 64 FLOAT NEG_INFINITY POS_INFINITY -0.0 "Negative zero default"
  APPEND_PARAMETER STR 256 STRING "default with spaces and 'quotes'" "String default (COSMOS 7.6 rejects a default longer than the field; 7.4.1 accepted 128 bits here)"
  APPEND_PARAMETER EMPTYSTR 64 STRING "" "Empty string default"
  APPEND_PARAMETER BLK 32 BLOCK 0xDEADBEEF "Binary default"
  APPEND_ARRAY_PARAMETER ARR 16 UINT 64 "Array parameter"
  APPEND_ARRAY_PARAMETER EMPTYARR 8 UINT 0 "Empty variable array"
  APPEND_PARAMETER REQ 8 UINT 0 10 5 "Required"
    REQUIRED
  APPEND_PARAMETER WITH_STATES 8 UINT 0 2 1 "Default is a state"
    STATE ZERO 0
    STATE ONE 1
    STATE TWO 2

COMMAND QUIRKS OUT_OF_ORDER BIG_ENDIAN "Parameters defined out of bit order"
  PARAMETER P_AT_32 32 16 UINT 0 10 0
  PARAMETER P_AT_0 0 16 UINT 0 10 0
  PARAMETER P_AT_16 16 16 UINT 0 10 0
  PARAMETER P_OVERLAP 16 8 UINT 0 10 0
    OVERLAP
  PARAMETER P_TAIL -16 16 UINT 0 10 0 "Negative offset"
  PARAMETER P_FILL 48 -16 BLOCK "" "Fill"

COMMAND QUIRKS DISABLED_CMD BIG_ENDIAN "Disabled command"
  DISABLED
  APPEND_PARAMETER A 8 UINT 0 1 0

COMMAND QUIRKS HIDDEN_CMD BIG_ENDIAN "Hidden command"
  HIDDEN
  APPEND_PARAMETER A 8 UINT 0 1 0

COMMAND QUIRKS RESTRICTED_CMD BIG_ENDIAN "Restricted command"
  RESTRICTED
  APPEND_PARAMETER A 8 UINT 0 1 0

COMMAND QUIRKS RELATED BIG_ENDIAN "Related items and screen"
  RELATED_ITEM QUIRKS LIMITS TEMP1
  RELATED_ITEM QUIRKS CONVERSIONS POLY
  SCREEN QUIRKS STATUS
  APPEND_PARAMETER A 8 UINT 0 1 0 "With a write conversion"
    GENERIC_WRITE_CONVERSION_START
      value * 2
    GENERIC_WRITE_CONVERSION_END

COMMAND QUIRKS VARCMD BIG_ENDIAN "Variable-size command"
  APPEND_PARAMETER LEN 16 UINT 0 100 0
  APPEND_PARAMETER DATA 0 BLOCK "" "Variable data"
    VARIABLE_BIT_SIZE LEN
  APPEND_PARAMETER TRAILER 16 UINT 0 100 0

COMMAND QUIRKS "CMD.DOT/SLASH" BIG_ENDIAN "Command name with dots and a slash"
  APPEND_PARAMETER "P.DOT" 8 UINT 0 1 0
`

// Later file: SELECT and modify packets from earlier files
const quirksSelect = String.raw`
SELECT_TELEMETRY QUIRKS ORDERING
  ITEM ADDED_LATER_AT_8 8 8 UINT "Added from a later file at bit 8"
    OVERLAP
  APPEND_ITEM ADDED_LATER_APPEND 16 UINT "Appended from a later file"

SELECT_COMMAND QUIRKS OUT_OF_ORDER
  SELECT_PARAMETER P_AT_0
    DESCRIPTION "Description changed by SELECT_PARAMETER"
  PARAMETER P_ADDED_LATER 8 8 UINT 0 1 0 "Added from a later file"
    OVERLAP
`

writeFileSync(join(tdir, 'cmd_tlm', 'a_quirks_tlm.txt'), quirksTlm)
writeFileSync(join(tdir, 'cmd_tlm', 'b_quirks_cmd.txt'), quirksCmd)
writeFileSync(join(tdir, 'cmd_tlm', 'z_quirks_select.txt'), quirksSelect)

// ---------------------------------------------------------------- bulk
const words = [
  'BATT',
  'VOLT',
  'CURR',
  'TEMP',
  'PRESS',
  'GYRO',
  'ACCEL',
  'MAG',
  'SUN',
  'STAR',
  'HTR',
  'VALVE',
  'WHEEL',
  'PANEL',
  'RADIO',
  'XMIT',
  'RECV',
  'MODE',
  'STAT',
  'ERR',
  'CNT',
  'SEQ',
  'FLAG',
  'BUS',
  'REG',
]
const units = [
  ['Volts', 'V'],
  ['Amps', 'A'],
  ['Celsius', '°C'],
  ['Pascals', 'Pa'],
  ['Degrees', 'deg'],
  ['Ohms', 'Ω'],
  ['Microseconds', 'µs'],
]

function bulkItems(n, isCmd, pIdx) {
  // Fixed layout, then emitted in a shuffled order with explicit offsets for
  // some packets so the definition order differs from the bit order.
  const defs = []
  let off = isCmd ? 64 : 64
  const header = isCmd
    ? [
        `  ID_PARAMETER OPCODE 0 16 UINT MIN MAX ${pIdx} "Opcode"`,
        `  PARAMETER CCSDSVER 16 3 UINT 0 0 0 "Ignored"`,
        `  PARAMETER CCSDSTYPE 19 1 UINT 1 1 1 "Ignored"`,
        `  PARAMETER SPARE 20 12 UINT 0 0 0`,
        `  PARAMETER SEQ 32 32 UINT MIN MAX 0`,
      ]
    : [
        `  ID_ITEM APID 0 16 UINT ${pIdx} "APID"`,
        `  ITEM CCSDSVER 16 3 UINT "Ignored"`,
        `  ITEM SEQFLAGS 19 2 UINT`,
        `  ITEM SEQCNT 21 11 UINT`,
        `  ITEM TIMESEC 32 32 UINT "Seconds"`,
      ]
  for (let i = 0; i < n; i++) {
    const name = `${pick(words)}_${pick(words)}_${String(i).padStart(4, '0')}`
    const r = rnd()
    const size = pick([8, 16, 16, 32, 32, 64])
    const type = r < 0.15 ? 'FLOAT' : r < 0.3 ? 'INT' : 'UINT'
    const fsize = type === 'FLOAT' ? (size >= 32 ? size : 32) : size
    const desc = `${name.replace(/_/g, ' ').toLowerCase()} sensor reading ${i}${rnd() < 0.05 ? ' – with “unicode” µ' : ''}`
    const lines = []
    if (isCmd) {
      const def = type === 'FLOAT' ? '0.0' : '0'
      lines.push(
        `  PARAMETER ${name} ${off} ${fsize} ${type} MIN MAX ${def} "${desc}"`,
      )
      if (rnd() < 0.1) lines.push('    REQUIRED')
    } else {
      lines.push(`  ITEM ${name} ${off} ${fsize} ${type} "${desc}"`)
    }
    const u = rnd() < 0.4 ? pick(units) : null
    if (u) lines.push(`    UNITS ${u[0]} ${u[1]}`)
    const r2 = rnd()
    if (r2 < 0.08 && type !== 'FLOAT' && !u) {
      if (isCmd)
        lines.push(
          `    STATE OFF 0`,
          rnd() < 0.3
            ? `    STATE ON 1 HAZARDOUS "Turns it on"`
            : `    STATE ON 1`,
        )
      else lines.push(`    STATE OFF 0 GREEN`, `    STATE ON 1 RED`)
    } else if (r2 < 0.2) {
      lines.push(
        `    ${isCmd ? 'POLY_WRITE_CONVERSION' : 'POLY_READ_CONVERSION'} ${(rnd() * 10).toFixed(2)} ${rnd().toFixed(4)}`,
      )
    }
    if (!isCmd && rnd() < 0.15 && !lines.some((l) => l.includes('STATE')))
      lines.push(`    LIMITS DEFAULT 1 ENABLED -100 -50 50 100`)
    defs.push(lines.join('\n'))
    // overlapping bitfield on some items
    if (rnd() < 0.08 && type === 'UINT' && size >= 16) {
      defs.push(
        isCmd
          ? `  PARAMETER ${name}_MSB ${off} 1 UINT 0 1 0 "MSB of ${name}"\n    OVERLAP`
          : `  ITEM ${name}_MSB ${off} 1 UINT "MSB of ${name}"\n    OVERLAP`,
      )
    }
    if (!isCmd && rnd() < 0.03) {
      defs.push(
        `  ITEM ${name}_DERIVED 0 0 DERIVED "Derived from ${name}"\n    GENERIC_READ_CONVERSION_START FLOAT 64\n      packet.read('${name}') * 1.0\n    GENERIC_READ_CONVERSION_END`,
      )
    }
    off += fsize
  }
  // Half the packets: shuffled definition order
  const body = pIdx % 2 === 0 ? shuffle(defs) : defs
  return [...header, ...body].join('\n')
}

let tlmText = ''
let cmdText = ''
let total = 0
for (let p = 0; p < Number(nTlm); p++) {
  const n = p === 0 ? 4000 : 20 + Math.floor(rnd() * 200)
  total += n
  tlmText += `\nTELEMETRY QUIRKS BULK_TLM_${String(p).padStart(4, '0')} BIG_ENDIAN "Bulk telemetry packet ${p}${p === 0 ? ' (4000 items)' : ''}"\n${bulkItems(n, false, 100 + p)}\n`
}
for (let p = 0; p < Number(nCmd); p++) {
  const n = 1 + Math.floor(rnd() * 40)
  total += n
  cmdText += `\nCOMMAND QUIRKS BULK_CMD_${String(p).padStart(4, '0')} BIG_ENDIAN "Bulk command ${p}"\n${bulkItems(n, true, 100 + p)}\n`
}
writeFileSync(join(tdir, 'cmd_tlm', 'c_bulk_tlm.txt'), tlmText)
writeFileSync(join(tdir, 'cmd_tlm', 'd_bulk_cmd.txt'), cmdText)
console.log(`bulk items ~${total}`)
