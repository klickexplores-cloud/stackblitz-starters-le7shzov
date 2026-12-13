import { useEffect, useState } from 'react';
import { useBeforeUnload, useBlocker } from 'react-router-dom';
import { PreviewSettings, useContent } from '../../context/ContentContext';
import { defaultSettings } from '../../data/defaultSettings';
import { needsNavigationReview, siteSettings } from '../../lib/siteSettings';
import { commitSettings, loadSettings, SettingsConflict, type SettingsWorkspace } from '../../services/siteSettings';
import type { SiteSettings } from '../../types';
import { renderSection } from '../home/sections';
import Footer from '../layout/Footer';
import Header from '../layout/Header';
import WhatsAppFloat from '../layout/WhatsAppFloat';
import AdminConfirm from './AdminConfirm';
import { adminButton, adminPrimary, useAdmin } from './AdminShell';
import SettingsPanels, { settingsTabs, type SettingsTab } from './SettingsPanels';
import StorefrontPreview from './StorefrontPreview';

export default function WebsiteSettings() {
  const { database, setEditorLocked } = useAdmin();
  const { media, categories, pages, sections } = useContent();
  const [opened, setOpened] = useState<SettingsWorkspace>();
  const [value, setValue] = useState<SiteSettings>(defaultSettings);
  const [tab, setTab] = useState<SettingsTab>('Brand identity');
  const [view, setView] = useState<'edit' | 'mobile' | 'desktop'>('edit');
  const [confirmation, setConfirmation] = useState<'publish' | 'discard' | 'defaults' | 'reload'>();
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [attempt, setAttempt] = useState(0);
  const dirty = Boolean(opened && JSON.stringify(value) !== JSON.stringify(opened.fields));
  const locked = busy || dirty;
  const blocked = useBlocker(({ currentLocation, nextLocation }) => locked && currentLocation.pathname !== nextLocation.pathname);
  useBeforeUnload((event) => { if (locked) event.preventDefault(); });

  useEffect(() => {
    setEditorLocked(locked);
    return () => setEditorLocked(false);
  }, [locked, setEditorLocked]);

  useEffect(() => {
    let active = true;
    loadSettings(database).then((workspace) => {
      if (!active) return;
      setOpened(workspace);
      setValue(workspace.fields);
      setConflict(false);
    }, (failure: unknown) => {
      if (active) setError(failure instanceof Error ? failure.message : 'Could not load website settings.');
    });
    return () => { active = false; };
  }, [database, attempt]);

  async function save(publish: boolean) {
    if (!opened || busy || conflict) return;
    setBusy(true);
    setError('');
    setNotice('');
    setConfirmation(undefined);
    try {
      const workspace = await commitSettings(database, opened, value, publish);
      setOpened(workspace);
      setValue(workspace.fields);
      setNotice(publish ? 'Website settings published.' : 'Draft saved. The storefront is unchanged.');
    } catch (failure) {
      setConflict(failure instanceof SettingsConflict);
      setError(failure instanceof Error ? failure.message : 'Could not save website settings.');
    } finally {
      setBusy(false);
    }
  }

  function reload() {
    setError('');
    setNotice('');
    setOpened(undefined);
    setConfirmation(undefined);
    setAttempt((current) => current + 1);
  }

  function discard() {
    if (!opened || conflict) return;
    setBusy(true);
    setConfirmation(undefined);
    setNotice('');
    setError('');
    commitSettings(database, opened, siteSettings(opened.published.data()), false).then((workspace) => {
      setOpened(workspace);
      setValue(workspace.fields);
      setNotice('Draft reset to the last published settings.');
    }, (failure: unknown) => {
      setConflict(failure instanceof SettingsConflict);
      setError(failure instanceof Error ? failure.message : 'Could not reset the draft.');
    }).finally(() => setBusy(false));
  }

  function reset() {
    const next = { ...value };
    delete next.theme;
    delete next.brandMedia;
    delete next.logoUrl;
    setValue(next);
    setConfirmation(undefined);
    setNotice('Brand artwork, colours, typography and button styling reset in the editor.');
  }

  const preview = siteSettings(value);
  const reviewLegacyNavigation = !!opened && needsNavigationReview(siteSettings(opened.published.data()).navigation);
  const modal = confirmation === 'publish' ? {
    title: 'Publish website settings?',
    body: reviewLegacyNavigation
      ? 'Publishing replaces the existing legacy navigation with the links shown in the editor. Review the link order and destinations before confirming. The previous settings will be archived privately.'
      : 'These settings apply across the storefront. A private revision will store the previous settings.',
    action: 'Confirm publish', confirm: () => void save(true),
  } : confirmation === 'discard' ? {
    title: 'Discard the draft?', body: 'Replace the saved draft and unsaved changes with the last published settings.',
    action: 'Discard draft', confirm: discard,
  } : confirmation === 'defaults' ? {
    title: 'Reset brand appearance?', body: 'Restore the bundled Klick artwork, palette, typefaces and button styles in this editor.',
    action: 'Reset branding', confirm: reset,
  } : confirmation === 'reload' ? {
    title: 'Reload settings?', body: 'Unsaved changes in this editor will be lost.',
    action: 'Reload settings', confirm: reload,
  } : undefined;

  return <div className="min-w-0 space-y-5">
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div><h1 className="text-4xl font-semibold">Website Settings</h1>
        <p className="mt-1 text-sm text-ink/65">Manage the branding and information customers see across the store.</p></div>
      {opened && <div className="flex flex-wrap gap-2">
        <button type="button" className={adminButton} disabled={busy || conflict} onClick={() => void save(false)}>Save draft</button>
        <button type="button" className={adminPrimary} disabled={busy || conflict} onClick={() => setConfirmation('publish')}>Publish settings</button>
      </div>}
    </div>

    {error && <p role="alert" className="rounded-lg border border-burgundy/30 bg-white p-3 text-sm text-burgundy">{error}</p>}
    {notice && <p role="status" className="rounded-lg border border-ink/10 bg-white p-3 text-sm">{notice}</p>}
    {reviewLegacyNavigation && <p className="rounded-lg border border-ink/10 bg-white p-3 text-sm">
      Published navigation contains legacy links. They stay on the storefront until you publish. In Navigation, review the destinations and reduce the list to six links before publishing.
    </p>}
    {dirty && <p role="status" className="text-sm text-burgundy">Unsaved changes</p>}
    {!opened && (error ? <button type="button" className={adminButton} onClick={reload}>Retry</button> : <p role="status">Loading settings…</p>)}
    {opened && <>
      <div className="flex flex-wrap gap-2 border-b border-ink/10 pb-3" role="group" aria-label="Settings editor view">
        {(['edit', 'desktop', 'mobile'] as const).map((item) => <button key={item} type="button" className={adminButton}
          aria-pressed={view === item} onClick={() => setView(item)}>
          {item === 'edit' ? 'Edit settings' : item === 'desktop' ? 'Desktop preview' : 'Mobile preview'}
        </button>)}
      </div>
      {view === 'edit' ? <fieldset disabled={busy} className="min-w-0 space-y-4">
        <legend className="sr-only">Website settings fields</legend>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Settings sections">
          {settingsTabs.map((item) => <button key={item} type="button" className={tab === item ? adminPrimary : adminButton}
            aria-pressed={item === tab} onClick={() => setTab(item)}>{item}</button>)}
        </div>
        <SettingsPanels tab={tab} value={value} onChange={setValue} media={media} categories={categories} pages={pages} />
      </fieldset> : <PreviewSettings settings={preview}>
        <StorefrontPreview mobile={view === 'mobile'} title={view === 'mobile' ? 'Mobile settings preview' : 'Desktop settings preview'}
          theme={preview.theme ?? {}}>
          <Header />
          {sections.filter(({ visible }) => visible).map((section) => renderSection(section, true))}
          <Footer />
          <WhatsAppFloat />
        </StorefrontPreview>
      </PreviewSettings>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={adminButton} disabled={busy || conflict} onClick={() => setConfirmation('discard')}>Discard changes</button>
        <button type="button" className={adminButton} disabled={busy} onClick={() => setConfirmation('defaults')}>Reset brand defaults</button>
        {conflict && <button type="button" className={adminButton} disabled={busy} onClick={() => setConfirmation('reload')}>Reload latest settings</button>}
      </div>
    </>}
    {blocked.state === 'blocked' ? <AdminConfirm title="Leave settings?" body="Unsaved changes will be lost."
      action="Leave settings" confirm={blocked.proceed} cancel={blocked.reset} disabled={busy} />
      : modal && <AdminConfirm {...modal} cancel={() => setConfirmation(undefined)} />}
  </div>;
}
