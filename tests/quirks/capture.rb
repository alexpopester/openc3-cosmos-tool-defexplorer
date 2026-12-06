# Captures get_target / get_tlm / get_cmd responses exactly as the COSMOS JSON-RPC
# API serializes them (checked byte for byte against HTTP on 7.4.1), for
# tests/fixtures/captured/. Run inside the cmd-tlm-api container:
#
#   docker exec -i <project>-openc3-cosmos-cmd-tlm-api-1 ruby - QUIRKS < tests/quirks/capture.rb \
#     > tests/fixtures/captured/quirks_$(version).json
#
# Packets are listed below so the fixture stays small; pass ALL as the second
# argument to take every packet of the target.
require 'openc3'
require 'openc3/io/json_rpc'

target = ARGV[0] || 'QUIRKS'
scope = 'DEFAULT'
TLM = %w(ORDERING REVERSED VARSIZE ARRAYS CONVERSIONS LIMITS TEXT IDS JSONPKT DELETES HIDDEN_PKT PKT.WITH.DOTS PKT/SLASH|PIPE MANYSTATES)
CMD = %w(NOOP CCSDS_CMD HAZARD LIMITS_MINMAX OUT_OF_ORDER DISABLED_CMD HIDDEN_CMD RESTRICTED_CMD RELATED VARCMD CMD.DOT/SLASH)

# The API's own serialization: the "result" member of a JSON-RPC success response
def api_json(value)
  s = OpenC3::JsonRpcSuccessResponse.new(value, 1).to_json(allow_nan: true)
  s[s.index('"result":') + 9..-2]
end

all = ARGV[1] == 'ALL'
tlm = all ? OpenC3::TargetModel.packets(target, type: :TLM, scope: scope).map { |p| p['packet_name'] } : TLM
cmd = all ? OpenC3::TargetModel.packets(target, type: :CMD, scope: scope).map { |p| p['packet_name'] } : CMD
packet = ->(name, type) { api_json(OpenC3::TargetModel.packet(target, name, type: type, scope: scope)) }

out = []
out << %({"cosmos_version":#{OpenC3::VERSION.to_json},"target_name":#{target.to_json},)
out << %("get_target":#{api_json(OpenC3::TargetModel.get(name: target, scope: scope))},)
out << %("tlm":[#{tlm.map { |n| packet.(n, :TLM) }.join(",\n")}],)
out << %("cmd":[#{cmd.map { |n| packet.(n, :CMD) }.join(",\n")}]})
puts out.join("\n")
