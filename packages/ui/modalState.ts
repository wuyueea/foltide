// Includes native dialogs during migration. Non-modal popovers also have
// role=dialog, so the role alone must never intercept the page's shortcuts.
export const modalSelector = ':is(dialog:modal,[role="dialog"][aria-modal="true"])'

export function activeModal() {
  return Array.from(document.querySelectorAll<HTMLElement>(modalSelector)).reverse().find(node=>!node.closest('[aria-hidden=true],[inert]'))
}
