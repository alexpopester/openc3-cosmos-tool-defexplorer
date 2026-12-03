# encoding: ascii-8bit

Gem::Specification.new do |s|
  s.name = 'openc3-cosmos-tool-defexplorer'
  s.summary = 'OpenC3 COSMOS Definition Explorer tool'
  s.description = <<-EOF
    Read-only COSMOS tool to browse and search every command and telemetry
    definition (packets, items, parameters, states, limits, conversions)
    without opening the target cmd_tlm files.
  EOF
  s.licenses = 'MIT'
  s.authors = ['Alex Pope']
  s.email = ['97473297+alexpopester@users.noreply.github.com']
  s.homepage = 'https://github.com/alexpopester/openc3-cosmos-tool-defexplorer'
  s.platform = Gem::Platform::RUBY
  s.required_ruby_version = '>= 3.0'

  if ENV['VERSION']
    s.version = ENV['VERSION'].dup
  else
    time = Time.now.strftime("%Y%m%d%H%M%S")
    s.version = '0.0.0' + ".#{time}"
  end
  s.files = Dir.glob("{targets,lib,public,tools,microservices}/**/*") + %w(Rakefile README.md LICENSE.md THIRD_PARTY_LICENSES.md plugin.txt)

  s.metadata = {
    "source_code_uri" => "https://github.com/alexpopester/openc3-cosmos-tool-defexplorer",
    "openc3_store_title" => "Definition Explorer",
    "openc3_store_description" => "Browse and search every command and telemetry definition: states, limits, conversions, bit layout, and copy-ready script snippets.",
    "openc3_store_keywords" => "definitions, database, cmd_tlm, search, ICD, tool",
    "openc3_cosmos_minimum_version" => "7.0.0",
  }
end
