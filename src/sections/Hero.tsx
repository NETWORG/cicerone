import { ChevronDown, Flag } from 'lucide-react';
// Crews' convoy on the road during Transalpine 2026.
import heroPhoto from '../assets/photos/2026/convoy.jpg';

export default function Hero() {
  return (
    <section
      id="home"
      className="relative min-h-screen flex flex-col items-center justify-center overflow-hidden"
    >
      {/* Background photo */}
      <div className="absolute inset-0">
        <img
          src={heroPhoto}
          alt="Rallye crews and their cars stopped by the road"
          className="hero-photo w-full h-full object-cover"
        />
        <div className="absolute inset-0 hero-gradient" />
      </div>

      {/* Content */}
      <div className="relative z-10 text-center px-4 max-w-4xl mx-auto">
        {/* Edition badge */}
        <div className="inline-flex items-center gap-2 border border-khaki-300/70 text-khaki-300 text-sm font-medium px-4 py-2 rounded-full mb-8">
          <Flag size={14} strokeWidth={1.5} />
          <span>The Liberation Trail · April 2027</span>
        </div>

        {/* Title */}
        <h1 className="font-display text-6xl sm:text-8xl md:text-9xl text-white leading-none mb-4 tracking-widest">
          CICERONE<br />
          {/* rally-400, not 500: the darker red is too low-contrast on the olive overlay. */}
          <span className="text-rally-400">RALLYE</span>
        </h1>

        <p className="font-stencil font-extrabold text-[1.65rem] sm:text-4xl md:text-[2.6rem] text-khaki-300 tracking-[0.12em] mb-4">
          2027: THE LIBERATION TRAIL
        </p>

        <p className="text-white/60 text-base sm:text-lg max-w-2xl mx-auto mb-2">
          Prague → Benelux → Hamburg → Prague
        </p>
        <p className="text-white/50 text-sm sm:text-base max-w-xl mx-auto mb-10">
          In 1944–45, the Allies fought their way from the Ardennes to northern Germany.
          In April 2027, we’re driving the same route from Prague.
        </p>

        {/* CTA */}
        <div className="flex flex-col sm:flex-row gap-4 justify-center">
          <a href="#story" className="btn-khaki justify-center text-base px-8 py-4">
            Why this route
          </a>
          <a href="#route" className="btn-ghost-light justify-center text-base px-8 py-4">
            Relive Transalpine 2026
          </a>
        </div>
      </div>

      {/* Scroll indicator */}
      <div className="absolute bottom-8 left-1/2 -translate-x-1/2 flex flex-col items-center gap-1 text-white/30 animate-bounce">
        <span className="text-xs tracking-widest uppercase">Scroll</span>
        <ChevronDown size={18} strokeWidth={1.5} />
      </div>
    </section>
  );
}
