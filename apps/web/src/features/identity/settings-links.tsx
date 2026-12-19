import Link from 'next/link';
import { NavIcon } from '../../components/nav-icons';
import styles from './settings-links.module.css';
import { settingsLinks, type WorkspaceRole } from './workspace-navigation';

/** Sections a small shop rarely needs, kept one step away from the daily menu. */
export function SettingsLinks({ role }: { role: WorkspaceRole }) {
  return <nav className={styles.links} aria-label="Más ajustes"><ul>
    {settingsLinks(role).map(link => <li key={link.href}><Link href={link.href}>
      {link.icon ? <NavIcon name={link.icon} className={styles.icon} /> : null}
      <span><strong>{link.label}</strong> <span className={styles.hint}>{link.hint}</span></span>
    </Link></li>)}
  </ul></nav>;
}
