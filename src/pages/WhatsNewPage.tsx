import { useEffect } from 'react';
import type { MouseEvent } from 'react';
import { FEED_TAGS, KEPT_TAGS, tagPage } from '../data/feedTags';
import type { FeedTag } from '../data/feedTags';
import { dayText, FEED_UPDATES } from '../data/feedUpdates';
import type { FeedUpdate } from '../data/feedUpdates';
import { MSP_GENERATOR } from '../utils/feedFormat';
import './WhatsNewPage.css';

/**
 * /whats-new: what each feed version added, and every tag MSP supports. For artists, so
 * the words come first and the tag stands small beside them. All of it comes from
 * src/data/feedUpdates.ts and src/data/feedTags.ts, as docs/feed-versions.md and
 * public/llms.txt do: write nothing about a version or a tag here.
 */

const mspLogo = '/msp-logo-192.png';

const GROUPS: { by: FeedTag['by']; title: string }[] = [
  { by: 'artist', title: 'You fill these in' },
  { by: 'both', title: 'MSP fills these in, and you can change them' },
  { by: 'msp', title: 'MSP does these by itself' },
];

const FIRST = FEED_UPDATES[0];

/** A text of the data files, with each `<tag>` in it set as code. */
function WithTags({ text }: { text: string }) {
  return text.split(/(<[a-z][\w:]*>)/i).map((part, i) => (i % 2 ? <code key={i}>{part}</code> : part));
}

/** A tag, with a link to the page about it when there is one. */
function Tag({ tag }: { tag: string }) {
  const page = tagPage(tag);
  return (
    <>
      <code>{`<${tag}>`}</code>
      {page && (
        <>
          {' '}
          <a
            className="whats-new-link"
            href={page.url}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`${page.site}: ${tag}`}
          >
            {page.site}
          </a>
        </>
      )}
    </>
  );
}

/** The changes that got no number, by day, the newest day first. */
function LaterChanges({ changes }: { changes: NonNullable<FeedUpdate['later']> }) {
  const days = [...new Set(changes.map(c => c.date))].reverse();
  return (
    <>
      <h4>Changes after that, with no new number</h4>
      {days.map(date => (
        <div key={date}>
          <p className="whats-new-date">{dayText(date)}</p>
          <ul>
            {changes.filter(c => c.date === date).map(c => <li key={c.what}><WithTags text={c.what} /></li>)}
          </ul>
        </div>
      ))}
    </>
  );
}

function Version({ update }: { update: FeedUpdate }) {
  return (
    <section className="whats-new-version">
      <h3>
        Version {update.version} <span className="whats-new-date">{dayText(update.date)}</span>
      </h3>
      <p>
        <strong>{update.title}</strong>{' '}
        {update !== FIRST && FEED_TAGS.filter(t => t.since === update.version).map(t => (
          <code key={t.tag}>{`<${t.tag}>`}</code>
        ))}
      </p>
      <p><WithTags text={update.what} /></p>
      {update === FIRST && (
        <p>
          The feeds already had every tag in <a href="#tags">the list below</a>, except the ones
          marked “New in version …”.
        </p>
      )}
      {update.later && <LaterChanges changes={update.later} />}
    </section>
  );
}

/**
 * The ☰ menu opens this page in its own tab, so the editor keeps a feed that is not saved
 * yet. The way back is then to close this tab. With no editor behind it (a link, a
 * bookmark), or in a browser that does not let a page close itself, the link opens it.
 */
function backToEditor(e: MouseEvent) {
  if (!window.opener || window.opener.closed) return;
  window.close();
  if (window.closed) e.preventDefault();
}

export function WhatsNewPage() {
  useEffect(() => { document.title = "What's New - MSP 2.0"; }, []);

  return (
    <div className="whats-new-page">
      <header className="header">
        <div className="header-title">
          <img src={mspLogo} alt="MSP Logo" className="header-logo" />
          <h1>What's New</h1>
        </div>
        <div className="header-actions">
          <a href="/" className="btn btn-secondary btn-small" onClick={backToEditor}>Back to the editor</a>
        </div>
      </header>

      <main className="whats-new-main">
        <p className="whats-new-intro">
          Your feed is a file that music and podcast apps read. Each piece of information in it
          has a tag: the title, the art, the credits. Here is what each version of the MSP feeds
          added, and every tag that MSP supports.
        </p>

        <h2>What each version added</h2>
        <p>
          MSP writes the version of a feed into its <code>{'<generator>'}</code> tag, for example
          “{MSP_GENERATOR}”. The number goes up only when MSP can write a new tag.
        </p>
        {[...FEED_UPDATES].reverse().map(update => <Version key={update.version} update={update} />)}

        <h2 id="tags">Tags MSP supports</h2>
        {GROUPS.map(({ by, title }) => (
          <section key={by}>
            <h3>{title}</h3>
            <ul className="whats-new-tags">
              {FEED_TAGS.filter(t => t.by === by).map(t => (
                <li key={t.tag}>
                  <strong>{t.label}</strong> <Tag tag={t.tag} />{' '}
                  {t.since > FIRST.version && <span className="whats-new-badge">New in version {t.since}</span>}
                  <p>{t.what}</p>
                </li>
              ))}
            </ul>
          </section>
        ))}
        <section>
          <h3>MSP keeps these</h3>
          <p>
            MSP has no field for these, but when you open a feed that has them, they stay in it.
            Almost every other tag stays too.
          </p>
          <ul className="whats-new-kept">
            {KEPT_TAGS.map(t => <li key={t.tag}>{t.what} <Tag tag={t.tag} /></li>)}
          </ul>
        </section>
      </main>
    </div>
  );
}
