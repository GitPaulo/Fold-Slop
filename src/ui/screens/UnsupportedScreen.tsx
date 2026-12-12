import type { Capability } from '../../platform/browser';
import { Tag } from '../components/Tag';
import styles from './Card.module.css';

export function UnsupportedScreen({
  capability,
}: {
  capability: Extract<Capability, { ok: false }>;
}) {
  return (
    <div className={styles.center}>
      <Tag className={styles.card} data-testid="unsupported">
        <span className="eyebrow">Fold Slop</span>
        <h1 className={styles.title}>This browser can't run the cloth</h1>
        <p className={styles.text}>
          The cloth is simulated on your graphics card with WebGPU, which isn't available here.
        </p>
        <ul className={styles.list}>
          <li>Use a recent desktop Chrome or Edge.</li>
          <li>Turn on hardware acceleration in the browser settings.</li>
          <li>Update your graphics drivers, then restart the browser.</li>
        </ul>
        <code className={styles.detail}>{capability.detail}</code>
        <a
          className={styles.link}
          href="https://caniuse.com/webgpu"
          target="_blank"
          rel="noreferrer"
        >
          Check WebGPU support
        </a>
      </Tag>
    </div>
  );
}
