import type { ParentProps } from 'solid-js';

export default function HeroPanel(props: ParentProps) {
	return (
		<div id="mainbody" class="box-hero">
			<div id="documentation" class="hero-grid-container">
				<div class="box-hero">
					<div class="box-noflex">{props.children}</div>
				</div>
			</div>
		</div>
	);
}
