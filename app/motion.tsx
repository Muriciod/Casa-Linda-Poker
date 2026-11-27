"use client";

import { Component, createRef, useLayoutEffect, useRef, type ReactNode } from "react";
import { flushSync } from "react-dom";

const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
function duration(token: string) {
  return parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--motion-" + token));
}

let navigation: ViewTransition | undefined;
let latestIntent = 0;
export function transitionScreen(update: () => void, source?: HTMLElement, alreadySelected = false) {
  if (alreadySelected && !navigation) return;
  const intent = ++latestIntent;
  navigation?.skipTransition();
  if (!document.startViewTransition || reduced()) { update(); return; }
  if (source) source.style.viewTransitionName = "session-detail";
  const transition = document.startViewTransition(() => {
    if (intent === latestIntent) flushSync(update);
  });
  navigation = transition;
  void transition.finished.finally(() => {
    if (source) source.style.removeProperty("view-transition-name");
    if (navigation === transition) navigation = undefined;
  });
}

export function dismissPanel(panel: HTMLElement | null, close: () => void) {
  if (!panel || !panel.animate || reduced()) { close(); return; }
  if (panel.dataset.leaving) return;
  panel.dataset.leaving = "true";
  const distance = panel.matches(".modal-card,.club-confirm") ? 18 : 6;
  const effect = panel.animate([{opacity: 1, translate: "0 0"}, {opacity: 0, translate: "0 " + distance + "px"}],
    {duration:duration("exit"), easing:"ease-in"});
  effect.onfinish = () => {
    delete panel.dataset.leaving;
    if (panel.isConnected) close();
  };
}

// The real text sets the width and remains available to assistive technology and print.
export function MotionNumber({value, format, enter = false}: {value:number; format:(value:number)=>string; enter?:boolean}) {
  const layer = useRef<HTMLElement>(null);
  const current = useRef(enter ? 0 : value);
  useLayoutEffect(() => {
    const visual = layer.current;
    if (!visual) return;
    const from = current.current;
    const end = () => {
      current.current = value;
      visual.parentElement?.removeAttribute("data-counting");
      visual.textContent = "";
    };
    if (from === value || reduced() || !Number.isFinite(value)) { end(); return; }
    const bounds = visual.parentElement!.getBoundingClientRect();
    if (bounds.bottom < 0 || bounds.top > innerHeight || !bounds.width) { end(); return; }
    const start = performance.now(), span = duration("count");
    visual.textContent = format(from);
    visual.parentElement!.setAttribute("data-counting", "");
    let frame = 0;
    const tick = (now:number) => {
      const t = Math.min(1, (now - start) / span);
      if (t >= 1 || reduced()) { end(); return; }
      current.current = from + (value - from) * (1 - (1 - t) ** 3);
      visual.textContent = format(current.current);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value, format]);
  return <bdi className="motion-number"><bdi>{format(value)}</bdi><bdi ref={layer} aria-hidden="true" /></bdi>;
}

type ListProps = {as?:"div"|"ul"|"ol"; className:string; order:string; children:ReactNode; role?:string; label?:string};
type Position = {element:HTMLElement; rect:DOMRect};

// React's pre-commit snapshot captures the old layout before filtering or sorting mutates it.
export class MotionList extends Component<ListProps> {
  private container = createRef<HTMLDivElement & HTMLUListElement & HTMLOListElement>();
  private effects = new Set<Animation>();
  getSnapshotBeforeUpdate(previous:ListProps) {
    if (previous.order === this.props.order || reduced() || !this.container.current?.animate) return null;
    const positions = new Map<string,Position>();
    for (const element of this.container.current.querySelectorAll<HTMLElement>(":scope > [data-motion-id]")) {
      const rect = element.getBoundingClientRect();
      if (rect.bottom >= 0 && rect.top < innerHeight) positions.set(element.dataset.motionId!, {rect, element});
    }
    return positions;
  }
  componentDidUpdate(_props:ListProps, _state:unknown, before:Map<string,Position>|null) {
    const root = this.container.current;
    if (!before || !root) return;
    for (const effect of this.effects) effect.cancel();
    this.effects.clear();
    const ease = getComputedStyle(root).getPropertyValue("--motion-ease").trim();
    const play = (element:HTMLElement, frames:Keyframe[], time:number, finish?:()=>void) => {
      const effect = element.animate(frames, {duration:time, easing:ease});
      this.effects.add(effect);
      effect.onfinish = effect.oncancel = () => { this.effects.delete(effect); finish?.(); };
    };
    const time = duration("layout");
    const remaining = Array.from(root.querySelectorAll<HTMLElement>(":scope > [data-motion-id]"));
    const after = remaining.map(element => ({element, rect:element.getBoundingClientRect()}));
    for (const {element, rect} of after) {
      const previous = before.get(element.dataset.motionId!);
      before.delete(element.dataset.motionId!);
      if (rect.bottom < 0 || rect.top >= innerHeight) continue;
      if (!previous) { play(element,[{opacity:.4,translate:"0 6px"},{opacity:1,translate:"0 0"}],time); continue; }
      const dx = previous.rect.left - rect.left, dy = previous.rect.top - rect.top;
      if (Math.abs(dx)+Math.abs(dy)>1) play(element,[{translate:dx+"px "+dy+"px"},{translate:"0 0"}],time);
    }
    const origin = root.getBoundingClientRect();
    for (const {element,rect} of before.values()) {
      if (element.isConnected) continue;
      // React has already removed the row. Its inert visual lasts only for the exit.
      element.inert = true;
      element.setAttribute("aria-hidden","true");
      element.removeAttribute("data-motion-id");
      Object.assign(element.style,{position:"absolute", pointerEvents:"none", margin:"0",
        left:rect.left-origin.left+"px",top:rect.top-origin.top+"px",width:rect.width+"px",height:rect.height+"px"});
      root.appendChild(element);
      play(element,[{opacity:.75},{opacity:0,scale:".98"}],duration("exit"),()=>element.remove());
    }
  }
  componentWillUnmount() { for (const effect of this.effects) effect.cancel(); }
  render() {
    const Tag=this.props.as ?? "div";
    return <Tag className={this.props.className+" motion-list"} ref={this.container} role={this.props.role} aria-label={this.props.label}>{this.props.children}</Tag>;
  }
}
