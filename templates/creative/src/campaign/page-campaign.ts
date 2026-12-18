import { Editor } from 'tldraw'
import { getPageBrandId } from '../brand/brand-theme'
import { getBrandCampaign, getCampaign } from './campaigns'

/** The campaign a page is for, or its brand's main campaign when the page has none of its own. */
export function getPageCampaign(editor: Editor) {
	const brandId = getPageBrandId(editor)
	const campaign = getCampaign(editor.getCurrentPage().meta.campaignId as string | undefined)
	return campaign && campaign.brandId === brandId ? campaign : getBrandCampaign(brandId)
}
