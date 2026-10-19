import { memo, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { resolveMarkdownFile, type MarkdownFile } from './markdown-links.ts';
import './markdown.css';

type MarkdownProps = {
  text: string; files?: readonly MarkdownFile[]; current?: MarkdownFile;
  openFile?(file: MarkdownFile): Promise<void>; openExternal?(url: string): Promise<void>;
};
function MarkdownContent({ text, files = [], current, openFile = (file: MarkdownFile) => window.ada.openArtifact(file.taskId, file.path), openExternal = (url: string) => window.ada.openExternalLink(url) }: MarkdownProps) {
  const [error, setError] = useState<string>();
  return <div className="markdown-body"><ReactMarkdown skipHtml remarkPlugins={[remarkGfm]} components={{
    a: ({ href, children }) => {
      const file = href ? resolveMarkdownFile(href, files, current) : undefined;
      const external = href && /^https?:\/\//i.test(href);
      if (!file && !external) return <span title="This link has no available delivered file.">{children}</span>;
      return <a href={href} onClick={event => {
        event.preventDefault(); setError(undefined);
        void (file ? openFile(file) : openExternal(href!)).catch(() => setError(file ? 'This delivered file is unavailable or has changed.' : 'Could not open this link.'));
      }}>{children}</a>;
    },
    img: ({ alt }) => <span>{alt || 'Image'}</span>,
    table: ({ children }) => <div className="markdown-table" tabIndex={0} role="region" aria-label="Table"><table>{children}</table></div>,
  }}>{text}</ReactMarkdown>{error && <p className="markdown-error" role="alert">{error}</p>}</div>;
}

const sameFile = (a: MarkdownFile | undefined, b: MarkdownFile | undefined) => a?.taskId === b?.taskId && a?.path === b?.path;
/** Equivalent snapshot objects must not remount links or discard an active reading selection. */
export const Markdown = memo(MarkdownContent, (a, b) => a.text === b.text && sameFile(a.current, b.current) && a.openFile === b.openFile && a.openExternal === b.openExternal &&
  (a.files?.length ?? 0) === (b.files?.length ?? 0) && (a.files ?? []).every((file, index) => sameFile(file, b.files?.[index])));
