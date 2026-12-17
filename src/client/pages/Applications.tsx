import {
	appLibrary,
	Keywords,
	Inline,
	route,
	translate,
	Translation,
	titled,
} from '../document-helpers.tsx';
import {
	ParticlesScript,
	TooltipScripts,
	ScramjetScripts,
	RegisterServiceWorkerScript,
	PageScripts,
	PageDescription,
} from '../components/HeadScripts.tsx';
import HeadContent from '../components/HeadContent.tsx';
import ProxyPreloads from '../components/ProxyPreloads.tsx';
import AntiExfil from '../components/AntiExfil.tsx';
import Header from '../components/Header.tsx';
import ProxySettings from '../components/ProxySettings.tsx';
import Footer from '../components/Footer.tsx';
import Placements from '../components/Placements.tsx';
import App from '../components/AppButton.tsx';

const links = {
	patreon: (text: string) => (
		<a href={route('/patreon')} target="_blank" rel="noopener noreferrer">
			{text}
		</a>
	),
	faq: (text: string) => <a href={route('/questions')}>{text}</a>,
};

export default function Applications() {
	return (
		<>
			<div id="apps-loader" class="apps-loader" role="status">
				<span class="loader-w" aria-hidden="true"></span>
				<p>{translate('apps.loading')}</p>
			</div>
			<Keywords />
			<AntiExfil />
			<div id="header" class="fullwidth">
				<Header />
			</div>
			<div id="background" class="fullwidth"></div>
			<Keywords />
			<div data-aos="fade-right" class="hero-grid-container">
				<div class="box-hero">
					<div class="hero-content">
						<div class="proxy-header text-center">
							<h1 class="bigtitle">
								{translate('header.apps.mobileLabel')}
							</h1>
							<p>{translate('apps.intro')}</p>
							<br />
							<p>
								<Translation id="apps.patreon" tags={links} />
							</p>
							<br />
							<Translation id="apps.faq" tags={links} />
						</div>
						<div class="proxy-form text-center">
							<div class="app-tabs" role="tablist">
								{[
									'all',
									...appLibrary.map(
										(category) => category.id
									),
								].map((id, index) => (
									<button
										type="button"
										role="tab"
										class={
											index
												? 'app-tab'
												: 'app-tab is-active'
										}
										aria-selected={index ? 'false' : 'true'}
									>
										{translate(`apps.categories.${id}`)}
									</button>
								))}
								<button
									type="button"
									role="tab"
									id="custom-app-tab"
									class="app-tab"
									aria-selected="false"
									hidden
								>
									{translate('apps.custom.category')}
								</button>
							</div>
							<div class="glist app-grid">
								{appLibrary.flatMap((category, group) =>
									category.apps.map((app) => (
										<App
											url={app.url}
											name={app.name}
											local={app.local}
											icon={app.icon}
											group={group}
											card
										/>
									))
								)}
							</div>
							<button
								type="button"
								id="add-custom-app"
								class="add-custom-app"
							>
								<i class="fas fa-plus" aria-hidden="true"></i>{' '}
								{translate('apps.custom.add')}
							</button>
							<dialog
								id="custom-app-dialog"
								class="custom-app-dialog"
							>
								<form
									id="custom-app-form"
									class="settings-content"
									novalidate
									data-remove-label={translate(
										'apps.custom.remove'
									)}
									data-error-name={translate(
										'apps.custom.invalidName'
									)}
									data-error-url={translate(
										'apps.custom.invalidUrl'
									)}
									data-error-limit={translate(
										'apps.custom.limit'
									)}
								>
									<div class="settings-header">
										<p class="cseltitle-main">
											{translate('apps.custom.title')}
										</p>
										<button
											type="button"
											id="custom-app-close"
											class="close-settings-btn"
											aria-label={translate(
												'apps.custom.cancel'
											)}
										>
											×
										</button>
									</div>
									<div class="setting-field">
										<label for="custom-app-name">
											{translate('apps.custom.name')}
										</label>
										<input
											id="custom-app-name"
											type="text"
											maxlength="40"
											required
											placeholder={translate(
												'apps.custom.namePlaceholder'
											)}
										/>
									</div>
									<div class="setting-field">
										<label for="custom-app-url">
											{translate('apps.custom.url')}
										</label>
										<input
											id="custom-app-url"
											type="text"
											inputmode="url"
											required
											spellcheck="false"
											placeholder="https://example.com"
										/>
									</div>
									<div class="setting-field">
										<label for="custom-app-icon">
											{translate('apps.custom.icon')}
										</label>
										<input
											id="custom-app-icon"
											type="text"
											spellcheck="false"
											placeholder="https://example.com/favicon.ico"
										/>
									</div>
									<p
										id="custom-app-error"
										class="setting-description custom-app-error"
										hidden
									></p>
									<div class="custom-app-actions">
										<button
											type="button"
											id="custom-app-cancel"
											class="link-button"
										>
											{translate('apps.custom.cancel')}
										</button>
										<button
											type="submit"
											id="custom-app-save"
											class="link-button primary"
										>
											{translate('apps.custom.save')}
										</button>
									</div>
								</form>
							</dialog>
							<ProxySettings />
						</div>
					</div>
				</div>
			</div>
			<Keywords />
			<Placements />
			<div id="footer" class="fullwidth">
				<Footer />
			</div>
			<Inline>
				<script src={route('assets/js/card.js', 'inline')} />
			</Inline>
		</>
	);
}

export function Head() {
	return (
		<>
			<title>
				{titled(
					`InvisiProxy LTS | ${translate('header.apps.mobileLabel')}`,
					translate('header.apps.label')
				)}
			</title>
			<PageDescription />
			<ProxyPreloads />
			<HeadContent />
			<ScramjetScripts />
			<RegisterServiceWorkerScript />
			<ParticlesScript />
			<TooltipScripts />
			<PageScripts />
		</>
	);
}
