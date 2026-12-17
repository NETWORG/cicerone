// The 2027 Liberation Trail story, between the hero and the 2026 recap.
// Tone rule for this edition: joke about the cars, never about the war.
// Historical lines here were checked against sources (US 2nd Infantry
// Division at Elsenborn Ridge and Plzeň, 17th Belgian Fusilier Battalion
// from Liège, Hamburg handed over on 3 May 1945) - re-check any new ones.

const CHAPTERS = [
  { number: 'I', name: 'Bohemia', line: 'May 1945: troops from the Ardennes reach Plzeň, an hour from home.' },
  { number: 'II', name: 'The Ardennes', line: 'Winter 1944–45: Bastogne and Elsenborn Ridge, with Spa-Francorchamps next door.' },
  { number: 'III', name: 'The Low Countries', line: 'Spring 1945: the Canadian-led liberation of the Netherlands.' },
  { number: 'IV', name: 'The North', line: '3 May 1945: Hamburg is handed over to the British without a fight.' },
  { number: 'V', name: 'Home', line: 'Back along the Elbe, the river that links Hamburg to Bohemia.' },
];

export default function StorySection() {
  return (
    <section id="story" className="section-pad paper-grid border-b border-kraft-500/40">
      <div className="max-w-5xl mx-auto">
        <div className="text-center max-w-2xl mx-auto mb-12">
          <p className="text-olive-700 text-sm font-semibold uppercase tracking-widest mb-3">
            The Liberation Trail · April 2027
          </p>
          <h2 className="font-display text-5xl md:text-6xl text-asphalt-100 mb-6 tracking-wide">
            WHY THIS ROUTE
          </h2>
          <p className="text-asphalt-300 text-base leading-relaxed mb-4">
            In May 1945, American troops, some of whom had held the line in the Ardennes that winter,
            liberated Plzeň together with Belgian volunteers from Liège. Plzeň, an hour from Prague,
            still celebrates them every May.
          </p>
          <p className="text-asphalt-300 text-base leading-relaxed">
            In April 2027 we’re driving their road the other way: across the Ardennes and the Low
            Countries to Hamburg, and home along the Elbe. Expect museums, memorials, a racetrack or
            two, too many waffles and at least one breakdown.
          </p>
        </div>

        <p className="font-typewriter text-xs font-bold uppercase tracking-[0.2em] text-olive-700 text-center mb-4">
          The route, pencilled in
        </p>
        <ol className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5 mb-14">
          {CHAPTERS.map((chapter) => (
            <li
              key={chapter.number}
              className="bg-paper-50 border border-kraft-500/60 rounded p-4 flex flex-col gap-1.5 shadow-sm"
            >
              <span className="font-typewriter text-xs text-olive-500 tracking-widest">
                CH. {chapter.number}
              </span>
              <span className="font-stencil font-extrabold text-2xl text-olive-700 tracking-wider uppercase leading-none">
                {chapter.name}
              </span>
              <span className="text-asphalt-400 text-sm leading-snug">{chapter.line}</span>
            </li>
          ))}
        </ol>

        <div className="text-center">
          <p className="font-display text-3xl md:text-4xl text-asphalt-100 tracking-wider mb-2">
            LOUD CARS. QUIET STOPS.
          </p>
          <p className="text-asphalt-400 text-sm max-w-xl mx-auto">
            We joke about our cars, never about the war. Cemeteries and memorials on the route are
            quiet stops: engines off, phones down.
          </p>
        </div>
      </div>
    </section>
  );
}
