export default function Footer() {
  return (
    <footer className="bg-olive-950 border-t border-olive-700 py-10 px-4 md:px-8">
      <div className="max-w-7xl mx-auto flex flex-col md:flex-row items-center justify-between gap-6">
        {/* Logo */}
        <div>
          <p className="font-display text-lg text-white tracking-widest">CICERONE RALLYE</p>
          <p className="text-khaki-300/80 text-xs mt-0.5">Loud cars. Quiet stops.</p>
        </div>

        {/* Nav links */}
        <nav className="flex flex-wrap justify-center gap-x-6 gap-y-2">
          {[
            ['#home', 'Liberation Trail 2027'],
            ['#route', 'Transalpine 2026'],
            ['#last-year', 'Gumbalkan 2025'],
          ].map(([href, label]) => (
            <a
              key={href}
              href={href}
              className="text-ink-300 hover:text-white text-sm transition-colors"
            >
              {label}
            </a>
          ))}
        </nav>

        {/* Copy */}
        <p className="text-ink-300 text-xs text-center md:text-right">
          Cicerone Rallye 2027
        </p>
      </div>
    </footer>
  );
}
