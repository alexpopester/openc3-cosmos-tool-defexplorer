# Build the plugin gem:  rake build VERSION=0.1.0
# (Trimmed from the COSMOS 7.6 plugin generator Rakefile; no Python parts.)
PLUGIN_NAME = Dir['*.gemspec'][0].split('.')[0..-2].join('.')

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

  # Build the tool into tools/defexplorer (pnpm if available, else npm)
  if File.exist?('package.json')
    runner = system('pnpm --version > /dev/null 2>&1') ? 'pnpm' : 'npm'
    sh("#{runner} run build") do |ok, status|
      raise "#{runner} run build failed" if !ok
    end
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
