import './motion.css';

/** A tick that pops in and draws itself; used on every success message. */
export function DoneTick() {
  return (
    <svg className="done-tick" viewBox="0 0 20 20" aria-hidden="true">
      <g className="done-burst">
        {[0, 45, 90, 135, 180, 225, 270, 315].map(a => <line key={a} x1="10" y1="-1.5" x2="10" y2="-4" transform={`rotate(${a} 10 10)`} />)}
      </g>
      <circle cx="10" cy="10" r="10" />
      <path d="M5.5 10.5l3 3 6-6.5" />
    </svg>
  );
}
