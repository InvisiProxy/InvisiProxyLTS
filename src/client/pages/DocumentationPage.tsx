import {
	Keywords,
	titled,
	Inline,
	route,
	SEO,
	translate,
} from '../document-helpers.tsx';
import { ParticlesScript, PageScripts } from '../components/HeadScripts.tsx';
import HeadContent from '../components/HeadContent.tsx';
import AntiExfil from '../components/AntiExfil.tsx';
import Header from '../components/Header.tsx';
import Documentation from '../components/Documentation.tsx';
import Footer from '../components/Footer.tsx';
import HeroPanel from '../components/HeroPanel.tsx';
import Placements from '../components/Placements.tsx';
import SocialMeta from '../components/SocialMeta.tsx';

export default function DocumentationPage() {
	return (
		<>
			<Keywords />
			<AntiExfil />
			<div id="header" class="fullwidth">
				<Header />
			</div>
			<div id="background" class="fullwidth"></div>
			<HeroPanel>
				<Documentation />
			</HeroPanel>
			<Placements />
			<div id="footer" class="fullwidth">
				<Footer />
			</div>
			<Keywords />
			<Inline>
				<script src={route('assets/js/card.js', 'inline')} />
			</Inline>
			<script
				innerHTML={`
      (function () {
        var v = document.getElementById('vsc');
        var t, a;
        v.addEventListener(
          'mouseenter',
          function () {
            t = setTimeout(function () {
              if (!a) {
                a = true;
                var e = new Audio(
                  '${route('assets/misc/visualstudiocode.mp3')}'
                );
                e.play();
                e.addEventListener(
                  'ended',
                  function () {
                    a = false;
                  },
                  false
                );
              }
            }, 1000);
          },
          false
        );
        v.addEventListener(
          'mouseleave',
          function () {
            clearTimeout(t);
          },
          false
        );
      })();
    `}
			/>
		</>
	);
}

export function Head() {
	return (
		<>
			<title>
				{titled(
					translate('docs.meta.title'),
					translate('header.docs.label')
				)}
			</title>
			<SEO>
				<meta
					name="robots"
					content="index, follow, max-image-preview:large"
				/>
				<meta
					name="description"
					content={translate('docs.meta.description')}
				/>
			</SEO>
			<SocialMeta
				title={translate('docs.meta.title')}
				description={translate('docs.meta.social')}
			/>
			<HeadContent />
			<ParticlesScript />
			<PageScripts />
		</>
	);
}
