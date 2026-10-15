import { useEffect, useState } from 'react';
import type { DesktopBridge } from '../../../../packages/protocol/src/index.ts';
import type { ExternalProject } from '../../../../packages/protocol/src/external-projects.ts';
import { Icon, InlineNotice, TextButton } from './design-system/components.tsx';
import './external-projects.css';

function ProjectIcon({ icon }: { icon?: string }) {
  const [failed, setFailed] = useState<string>();
  return icon && failed !== icon ? <img className="external-project-icon" src={icon} alt="" draggable={false} onError={() => setFailed(icon)} /> : <Icon name="window" />;
}

type ProjectBridge = Pick<DesktopBridge, 'externalProjects' | 'externalProjectAction'>;
export function ExternalProjects({ refresh = 0, bridge = window.ada }: { refresh?: number; bridge?: ProjectBridge }) {
  const [projects, setProjects] = useState<ExternalProject[]>(), [error, setError] = useState<string>();
  const [busy, setBusy] = useState<string>();
  useEffect(() => {
    let current = true;
    void bridge.externalProjects().then(value => { if (current) { setProjects(value); setError(undefined); } }).catch(() => { if (current) setError('Could not read the project launchers on this PC.'); });
    return () => { current = false; };
  }, [refresh, bridge]);
  async function act(project: ExternalProject, action: 'launch' | 'open-source') {
    setBusy(project.id); setError(undefined);
    try { await bridge.externalProjectAction({ id: project.id, action }); }
    catch (error) { setError(error instanceof Error ? error.message : 'The project could not be opened.'); }
    finally { setBusy(undefined); }
  }
  if (projects?.length === 0 && !error) return null;
  return <section className="external-projects" aria-label="Projects on this PC"><h3>On this PC</h3>
    {error && <InlineNotice tone="danger">{error}</InlineNotice>}
    {!projects && !error && <p className="toolkit-muted" role="status">Loading project launchers…</p>}
    {projects?.map(project => <article className="external-project" key={project.id}>
      <div className="external-project-heading"><ProjectIcon icon={project.icon} /><h4>{project.name}</h4><span>{project.launchStatus === 'available' ? 'Installed' : 'App unavailable'}</span></div>
      <p>{project.purpose}</p>
      {project.sourceRoot && <p className="external-project-path" title={project.sourceRoot}>{project.sourceRoot}</p>}
      <div className="external-project-actions"><TextButton icon="arrow" disabled={Boolean(busy) || project.launchStatus !== 'available'} onClick={() => void act(project, 'launch')}>{busy === project.id ? 'Opening…' : `Open ${project.name}`}</TextButton>
        <TextButton icon="group" disabled={Boolean(busy) || project.sourceStatus !== 'available'} onClick={() => void act(project, 'open-source')}>Source folder</TextButton></div>
    </article>)}
  </section>;
}
