# Build the plugin gem:  rake build VERSION=0.1.0
#
# The built tool (tools/) is kept in git, so this also works where there is no
# Node, such as `openc3.sh cli rake build VERSION=0.1.3`. prebuilt.sha256 is a
# fingerprint of the sources that tools/ was built from. Run the build with Node
# and commit tools/ and prebuilt.sha256 after changing the sources.
#
# (Trimmed from the COSMOS 7.6 plugin generator Rakefile; no Python parts.)
PLUGIN_NAME = Dir['*.gemspec'][0].split('.')[0..-2].join('.')

require 'digest'

STAMP_FILE = 'prebuilt.sha256'

# Everything that can change the built tool. Line endings don't count.
def source_fingerprint
  files = Dir.glob('src/**/*').select { |f| File.file?(f) }
  files += %w(package.json pnpm-lock.yaml vite.config.js)
  digest = Digest::SHA256.new
  files.sort.each do |f|
    content = File.binread(f).gsub("\r\n", "\n")
    content = content.gsub(/^  "version": .*$/, '') if f == 'package.json'
    digest << f << "\0" << content << "\0"
  end
  digest.hexdigest
end

def prebuilt_current?
  File.exist?('tools/defexplorer/main.js') && File.exist?(STAMP_FILE) &&
    File.read(STAMP_FILE).strip == source_fingerprint
end

# Record that tools/ was just built from the current sources
task :stamp do
  File.write(STAMP_FILE, source_fingerprint + "\n")
end

task :require_version do
  unless ENV['VERSION']
    puts "VERSION is required: rake build VERSION=X.Y.Z"
    exit 1
  end
end

task :build => [:require_version] do
  _, platform, *_ = RUBY_PLATFORM.split("-")
  if platform == 'mswin32' or platform == 'mingw32'
    puts "Warning: Building gem on Windows will lose file permissions"
  end

  # Build the tool into tools/defexplorer (pnpm if available, else npm).
  # Without Node or the installed packages, use the copy in git.
  node = system('node --version > /dev/null 2>&1')
  if node && File.directory?('node_modules')
    runner = system('pnpm --version > /dev/null 2>&1') ? 'pnpm' : 'npm'
    sh("#{runner} run build") do |ok, status|
      raise "#{runner} run build failed" if !ok
    end
    Rake::Task[:stamp].invoke
  elsif prebuilt_current?
    puts "Node or node_modules not found: using the prebuilt tool in tools/defexplorer"
  else
    raise "The sources changed since tools/defexplorer was built. Rebuild it where Node is installed: " \
          "`pnpm install`, then `rake build VERSION=X.Y.Z`. Then commit tools/ and #{STAMP_FILE}."
  end

  split_version = ENV['VERSION'].to_s.split('.')
  major = split_version[0]
  minor = split_version[1]
  if ENV['VERSION'] =~ /[a-zA-Z]+/
    # Prerelease version
    remainder = split_version[2..-1].join(".")
    remainder.gsub!('-', '.pre.') # Rubygems replaces dashes with .pre.
    remainder_split = remainder.split('.')
    patch = remainder_split[0]
    other = remainder_split[1..-1].join('.')
    gem_version = "#{major}.#{minor}.#{patch}.#{other}"
  else
    gem_version = ENV['VERSION']
  end
  gem_name = PLUGIN_NAME + '-' + gem_version + '.gem'
  sh('gem', 'build', PLUGIN_NAME)
  puts "Built #{gem_name}: upload it in COSMOS Admin Console -> Plugins"
end
