import { Camera } from 'lucide-react';
import PhotoStream from '../components/PhotoStream';

export default function FollowSection() {
  return (
    <section id="follow" className="section-pad bg-asphalt-950">
      <div className="max-w-3xl mx-auto text-center">
        <p className="text-rally-500 text-sm font-semibold uppercase tracking-widest mb-3">
          Transalpine 2026
        </p>
        <h2 className="font-display text-5xl md:text-6xl text-asphalt-100 mb-6 tracking-wide">
          PHOTOS FROM THE ROAD
        </h2>

        <div className="card p-8 sm:p-10 border-dashed border-asphalt-600">
          <Camera size={40} strokeWidth={1} className="text-asphalt-500 mx-auto mb-6" />
          <p className="text-asphalt-100 text-lg font-medium mb-3">Straight from the crews' phones</p>
          <p className="text-asphalt-400 text-sm leading-relaxed max-w-md mx-auto mb-6">
            Every photo and video the crews shared on the road in 2026. The pins on the map above
            show where each one was taken.
          </p>
          <PhotoStream />
        </div>
      </div>
    </section>
  );
}


