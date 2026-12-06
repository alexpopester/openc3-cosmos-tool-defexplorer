# encoding: ascii-8bit

Gem::Specification.new do |s|
  s.name = 'openc3-cosmos-tool-defexplorer'
  s.summary = 'OpenC3 COSMOS Definition Explorer tool'
  s.description = <<-EOF
    Read-only COSMOS tool to browse, search and check every command and
    telemetry definition: states, limits, conversions, bit layout, definition
    problems, ICD export and copy-ready script snippets.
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
    "openc3_store_description" => "Browse, search and check every command and telemetry definition without opening cmd_tlm files: states, limits, conversions, a bit layout map, problems COSMOS only logs (duplicate IDs, overlaps, defaults that don't fit), ICD export to CSV or Markdown, and copy-ready script snippets. Read-only. Tested on COSMOS Core 7.4.1 and 7.6.0; not yet tested on COSMOS Enterprise (per-user caching and role-based target hiding are unverified there).",
    "openc3_store_keywords" => "definitions, database, cmd_tlm, search, ICD, export, bit layout, lint, tool",
    "openc3_store_image" => "public/store_img.png",
    "openc3_cosmos_minimum_version" => "7.0.0",
  }
end
