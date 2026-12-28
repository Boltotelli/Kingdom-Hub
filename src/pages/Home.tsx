import { KINGDOM, type Kingdom } from '../api.ts';
import { useT } from '../i18n.tsx';
import { Shield } from '../ui.tsx';

export function Home({ kingdom }: { kingdom: Kingdom }) {
  const { t } = useT();
  return (
    <div className="home">
      <h1>{t('kingdom')} {KINGDOM}</h1>
      <p className="lead">{t('napIntro')}</p>
      <ul className="arms">
        {kingdom.alliances.filter((a) => a.is_nap && a.active).map((a) => (
          <li key={a.id}><Shield tag={a.tag} size={104} /><strong>{a.tag}</strong><span>{a.name}</span></li>
        ))}
      </ul>
    </div>
  );
}
