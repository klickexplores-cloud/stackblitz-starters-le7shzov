import { useEffect, useState, type MouseEvent } from 'react';
import { EditorContent, useEditor, useEditorState } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import TextAlign from '@tiptap/extension-text-align';
import {
  AlignCenter, AlignLeft, AlignRight, Bold, Italic, Link2, List, ListOrdered, Strikethrough, Underline,
} from 'lucide-react';
import { sanitizeHref, sanitizeRichText, type RichNode } from '../../lib/infoContent';
import { adminButton, adminInput } from './AdminShell';

export default function RichTextEditor({ content, onChange, label, disabled }: {
  content: RichNode; onChange: (value: RichNode) => void; label: string; disabled: boolean;
}) {
  const [link, setLink] = useState<string | null>(null);
  const [error, setError] = useState('');
  const editor = useEditor({
    immediatelyRender: false,
    extensions: [
      StarterKit.configure({
        heading: { levels: [2, 3, 4] },
        blockquote: false, code: false, codeBlock: false, horizontalRule: false, trailingNode: false,
        link: { openOnClick: false, autolink: false, linkOnPaste: false, isAllowedUri: (url) => Boolean(sanitizeHref(url)) },
      }),
      TextAlign.configure({ types: ['heading', 'paragraph'], alignments: ['left', 'center', 'right'] }),
    ],
    content,
    editorProps: { attributes: {
      class: 'cms-rich-content min-h-28 p-4 text-sm leading-relaxed outline-none',
      role: 'textbox', 'aria-label': label, 'aria-multiline': 'true',
    } },
    onUpdate: ({ editor: current }) => onChange(sanitizeRichText(current.getJSON())),
  });

  const active = useEditorState({
    editor,
    selector: ({ editor: current }) => ({
      bold: current?.isActive('bold'),
      italic: current?.isActive('italic'),
      underline: current?.isActive('underline'),
      strike: current?.isActive('strike'),
      bullet: current?.isActive('bulletList'),
      ordered: current?.isActive('orderedList'),
      link: current?.isActive('link'),
      align: ['center', 'right'].find((textAlign) => current?.isActive({ textAlign })) ?? 'left',
      level: [2, 3, 4].find((level) => current?.isActive('heading', { level })) ?? 0,
    }),
  });

  useEffect(() => {
    editor?.setEditable(!disabled, false);
  }, [disabled, editor]);

  if (!editor) return <p role="status" className="p-4 text-sm text-ink/65">Loading editor…</p>;

  function applyLink() {
    if (!editor || link === null) return;
    const href = sanitizeHref(link);
    if (!href) {
      setError('Use a full HTTP or HTTPS URL, or an internal path starting with one slash.');
      return;
    }
    if (editor.state.selection.empty && !editor.isActive('link')) {
      setError('Select the text you want to link first.');
      return;
    }
    editor.chain().focus().extendMarkRange('link').setLink({ href }).run();
    setLink(null);
    setError('');
  }

  const preserveSelection = (event: MouseEvent<HTMLButtonElement>) => event.preventDefault();
  const options = [
    { label: 'Bold', icon: Bold, active: active?.bold, run: () => editor.chain().focus().toggleBold().run() },
    { label: 'Italic', icon: Italic, active: active?.italic, run: () => editor.chain().focus().toggleItalic().run() },
    { label: 'Underline', icon: Underline, active: active?.underline, run: () => editor.chain().focus().toggleUnderline().run() },
    { label: 'Strikethrough', icon: Strikethrough, active: active?.strike, run: () => editor.chain().focus().toggleStrike().run() },
    { label: 'Bullet list', icon: List, active: active?.bullet, run: () => editor.chain().focus().toggleBulletList().run() },
    { label: 'Numbered list', icon: ListOrdered, active: active?.ordered, run: () => editor.chain().focus().toggleOrderedList().run() },
    { label: 'Align left', icon: AlignLeft, active: active?.align === 'left', run: () => editor.chain().focus().setTextAlign('left').run() },
    { label: 'Align center', icon: AlignCenter, active: active?.align === 'center', run: () => editor.chain().focus().setTextAlign('center').run() },
    { label: 'Align right', icon: AlignRight, active: active?.align === 'right', run: () => editor.chain().focus().setTextAlign('right').run() },
    { label: 'Edit link', icon: Link2, active: active?.link || link !== null, run: () => {
      setError('');
      setLink(String(editor.getAttributes('link').href ?? ''));
    } },
  ];
  return (
    <div>
      <div className="flex flex-wrap items-center gap-1 border-b border-ink/10 bg-[#f8f5f5] p-2" role="group" aria-label="Text formatting">
        <select aria-label="Paragraph or heading" value={active?.level ?? 0} className="mr-1 rounded-md border border-ink/15 bg-white px-2 py-1.5 text-xs"
          onChange={(event) => {
            const level = Number(event.target.value);
            if (level === 2 || level === 3 || level === 4) editor.chain().focus().setHeading({ level }).run();
            else editor.chain().focus().setParagraph().run();
          }}>
          <option value={0}>Paragraph</option><option value={2}>Heading 2</option><option value={3}>Heading 3</option><option value={4}>Heading 4</option>
        </select>
        {options.map(({ label: option, icon: Icon, active: pressed, run }) => (
          <button type="button" key={option} aria-label={option} title={option} aria-pressed={Boolean(pressed)}
            className={`rounded-md p-2 transition hover:bg-[#eee3e6] ${pressed ? 'bg-[#eee3e6] text-burgundy' : 'text-ink/75'}`}
            onMouseDown={preserveSelection} onClick={run}><Icon size={16} aria-hidden="true" /></button>
        ))}
      </div>
      {link !== null && <div className="border-b border-ink/10 p-3">
        <label className="block text-xs font-semibold">Link URL
          <input value={link} onChange={(event) => setLink(event.target.value)} className={adminInput}
            onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); applyLink(); } }} />
        </label>
        <div className="mt-2 flex flex-wrap gap-2">
          <button type="button" className={adminButton} onClick={applyLink}>Apply link</button>
          {active?.link && <button type="button" className={adminButton} onClick={() => {
            editor.chain().focus().extendMarkRange('link').unsetLink().run(); setLink(null); setError('');
          }}>Remove link</button>}
          <button type="button" className={adminButton} onClick={() => { setLink(null); setError(''); }}>Cancel</button>
        </div>
        {error && <p role="alert" className="mt-2 text-sm text-burgundy">{error}</p>}
      </div>}
      <EditorContent editor={editor} />
    </div>
  );
}
