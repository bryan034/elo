export type WorkspaceService = 'roadmap' | 'jobs';

export function emitWorkspaceChanged(service: WorkspaceService) {
 window.dispatchEvent(new CustomEvent(`elo:workspace-changed:${service}`));
}

export function onWorkspaceChanged(service: WorkspaceService, handler: () => void) {
 const event = `elo:workspace-changed:${service}`;
 window.addEventListener(event, handler);
 return () => window.removeEventListener(event, handler);
}
