import './motion.css';

/** A tick that pops in and draws itself; used on every success message. */
export function DoneTick() {
  return (
    <svg className="done-tick" viewBox="0 0 20 20" aria-hidden="true">
      <circle cx="10" cy="10" r="10" />
      <path d="M5.5 10.5l3 3 6-6.5" />
    </svg>
  );
}
