import { TanStackDevtools } from "@tanstack/react-devtools";
import { ReactQueryDevtoolsPanel } from "@tanstack/react-query-devtools";
import {
	createRootRouteWithContext,
	HeadContent,
	Scripts,
} from "@tanstack/react-router";
import { TanStackRouterDevtoolsPanel } from "@tanstack/react-router-devtools";
import { Analytics } from "@vercel/analytics/react";
import { AppWrapper } from "@/client/components/AppWrapper";
import type { RouterContext } from "@/router";
import appCss from "@/router/routes/styles.css?url";

export const Route = createRootRouteWithContext<RouterContext>()({
	head: () => ({
		meta: [
			{
				charSet: "utf-8",
			},
			{
				name: "viewport",
				content: "width=device-width, initial-scale=1",
			},
			{
				title: "Jaime Wu | Fullstack Software Engineer",
			},
			{
				name: "description",
				content:
					"Jaime Wu is a fullstack software engineer working with TypeScript and .NET. Follow a penguin through projects and experience.",
			},
			{ name: "theme-color", content: "#141a36" },
			{
				property: "og:title",
				content: "Jaime Wu | Fullstack Software Engineer",
			},
			{
				property: "og:description",
				content:
					"Waddling through code, one line at a time, in the world of TypeScript & .NET.",
			},
			{ property: "og:type", content: "website" },
			{ property: "og:image", content: "/pengwu.jpg" },
			{ name: "twitter:card", content: "summary_large_image" },
		],
		links: [
			{
				rel: "stylesheet",
				href: appCss,
			},
			{
				rel: "icon",
				href: "/icons/icon-32.png",
				type: "image/png",
				sizes: "32x32",
			},
			{ rel: "apple-touch-icon", href: "/icons/icon-192.png" },
			{ rel: "manifest", href: "/manifest.json" },
			{ rel: "preload", href: "/pengwu/sprite.png", as: "image" },
		],
	}),
	shellComponent: RootDocument,
});

function RootDocument({ children }: { children: React.ReactNode }) {
	return (
		<html lang="en" className="dark">
			<head>
				<HeadContent />
			</head>
			<body>
				<AppWrapper>{children}</AppWrapper>
				<Analytics />
				<TanStackDevtools
					config={{
						position: "bottom-right",
					}}
					plugins={[
						{
							name: "Tanstack Router",
							render: <TanStackRouterDevtoolsPanel />,
						},
						{
							name: "Tanstack Query",
							render: <ReactQueryDevtoolsPanel />,
						},
					]}
				/>
				<Scripts />
			</body>
		</html>
	);
}
