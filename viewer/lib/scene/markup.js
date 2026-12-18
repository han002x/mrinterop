import { paneHandle } from '../panes.js';

// The scene's three panes: model browser | 3D stage | selection. Resizing is
// bound by engine.js with lib/panes.js, like every other paned page.
export const sceneMarkup = `<div id="app" class="scene-document panes">
    <aside id="left-panel" class="pane side-panel left hidden" data-side="left">
      <header class="sidebar-header">
        <span id="model-name">model</span>
      </header>

      <nav id="tabs" class="tabs">
        <button class="tab active" data-tab="model">Model</button>
        <button class="tab" data-tab="document">Document</button>
      </nav>

      <div class="panel-body">
        <!-- MODEL TAB ------------------------------------------------------ -->
        <div class="tab-page active" data-tab-page="model">
          <section class="panel">
            <h2>Scene</h2>
            <dl id="scene-stats"></dl>
          </section>

          <section class="panel">
            <h2>Objects <span id="mesh-count" class="badge"></span>
              <button id="show-all" class="head-btn" title="Show every hidden element (Shift+H)" hidden></button></h2>
            <div id="phase-row" class="phase-row" hidden>
              <label for="phase-select">Phase</label>
              <select id="phase-select"></select>
            </div>
            <label id="lines-row" class="phase-row lines-row" hidden
                   title="Show or hide line geometry">
              <input id="lines-toggle" type="checkbox" /> Lines <span id="lines-count" class="badge"></span>
            </label>
            <ul id="mesh-list"></ul>
          </section>

          <section class="panel" id="views-panel" hidden>
            <h2>Views <span id="views-count" class="badge"></span></h2>
            <ul id="views-list" class="obj-list"></ul>
          </section>

          <section class="panel" id="links-panel" hidden>
            <h2>Linked files <span id="links-count" class="badge"></span></h2>
            <ul id="links-list" class="obj-list"></ul>
          </section>
        </div>

        <!-- DOCUMENT TAB --------------------------------------------------- -->
        <div class="tab-page" data-tab-page="document">
          <section class="panel">
            <h2>Document metadata</h2>
            <div id="doc-meta"></div>
          </section>

          <section class="panel" id="doc-nodes-panel">
            <h2>Metadata records <span id="doc-nodes-count" class="badge"></span></h2>
            <input id="meta-search" class="search" type="search"
                   placeholder="Filter records &amp; strings…" />
            <ul id="doc-nodes-list"></ul>
          </section>
        </div>
      </div>

      ${paneHandle('left')}
    </aside>

    <div class="pane-main scene-stage">
      <canvas id="viewport"></canvas>
      <div class="scene-camera"><button class="btn btn-sm scene-fit-all">Fit all</button><button class="btn btn-sm scene-fit-selection">Frame selection</button></div>
    </div>

    <aside id="right-panel" class="pane side-panel right hidden" data-side="right">
      ${paneHandle('right')}

      <div class="panel-body">
        <div id="sel-nav" class="sel-nav" hidden>
          <button id="sel-back" title="Back to the previous selection">← Back</button>
          <span id="sel-title"></span>
        </div>

        <section class="panel" id="params-panel" hidden>
          <h2>Properties <span id="params-count" class="badge"></span></h2>
          <input id="params-search" class="search" type="search"
                 placeholder="Filter properties…" />
          <div id="params-list"></div>
        </section>

        <section class="panel" id="relations-panel" hidden>
          <h2>Relations <span id="relations-count" class="badge"></span></h2>
          <div id="relations-out"></div>
          <div id="relations-in"></div>
        </section>

        <section class="panel" id="detail-panel">
          <h2>Selection
            <button id="sel-hide" class="head-btn" title="Hide this element (H)" hidden>hide</button></h2>
          <p id="selection-empty" class="muted small">Nothing selected</p>
          <dl id="geometry-detail"></dl>
        </section>

        <section class="panel" id="node-extras-panel" hidden>
          <h2>Object metadata <span id="node-extras-count" class="badge"></span></h2>
          <dl id="node-extras"></dl>
        </section>
      </div>
    </aside>

    <div id="toast" class="toast hidden"></div>
    <div id="load-status" class="load-status hidden" role="status" aria-live="polite"></div>
  </div>`;
