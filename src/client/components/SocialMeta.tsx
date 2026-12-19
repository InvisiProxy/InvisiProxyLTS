import { route, SEO, translate } from '../document-helpers.tsx';

export default function SocialMeta(props: {
	title: string;
	description: string;
	twitterDescription?: string;
}) {
	return (
		<>
			<SEO>
				<meta property="og:site_name" content="InvisiProxy LTS" />
				<meta property="og:title" content={props.title} />
				<meta property="og:type" content="website" />
				<meta property="og:description" content={props.description} />
			</SEO>
			<meta property="og:image" content={route('assets/img/hero.webp')} />
			<meta
				property="og:image:secure_url"
				content={route('assets/img/hero.webp')}
			/>
			<SEO>
				<meta
					property="og:image:alt"
					content={translate('common.logoAlt')}
				/>
				<meta name="twitter:card" content="summary_large_image" />
				<meta name="twitter:site" content="@titaniumnetdev" />
				<meta name="twitter:creator" content="@titaniumnetdev" />
				<meta name="twitter:title" content={props.title} />
				<meta
					name="twitter:description"
					content={props.twitterDescription ?? props.description}
				/>
				<meta
					name="twitter:image"
					content={route('assets/img/hero.webp')}
				/>
				<meta
					name="twitter:image:alt"
					content={translate('common.logoAlt')}
				/>
			</SEO>
		</>
	);
}
