// Display the supplied artwork at its original proportions, with theme colors.
class UnvagueLogo extends HTMLElement {
  connectedCallback() {
    if (this.firstElementChild) return;
    const id = 'logo-' + (++UnvagueLogo.count);
    this.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="147 420 720 184" role="img" aria-label="Unvague">
      <defs>
        <filter id="${id}" color-interpolation-filters="sRGB">
          <feColorMatrix in="SourceGraphic" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 -1.4 0 1.2" result="ink"/>
          <feFlood style="flood-color:var(--logo-ink)" />
          <feComposite in2="ink" operator="in" result="wordmark"/>
          <feColorMatrix in="SourceGraphic" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  -1.75 0 1.75 0 -0.12" result="arrow"/>
          <feFlood style="flood-color:var(--logo-arrow)" />
          <feComposite in2="arrow" operator="in" />
          <feMerge><feMergeNode in="wordmark"/><feMergeNode/></feMerge>
        </filter>
      </defs>
      <image href="unvague.png" width="1024" height="1024" filter="url(#${id})"/>
    </svg>`;
  }
}
UnvagueLogo.count = 0;
customElements.define('unvague-logo', UnvagueLogo);
