// @ts-check
const { test, expect } = require('@playwright/test');

const BASE_URL = 'http://localhost:4173';

async function forcePhase1SelectionDataJs(page) {
  await page.route('**/assets/js/data.js*', async route => {
    const resp = await route.fetch();
    let body = await resp.text();
    body += `\n;(function(){ if (window.SITE_DATA && Array.isArray(window.SITE_DATA.clientAlbums)) { window.SITE_DATA.clientAlbums.forEach((a, i) => { if (i === 0) a.slug = 'teste-definitivo'; a.phase = 'proofing'; a.selectionLocked = false; a.selectedIds = []; a.photoComments = {}; a.status = 'awaiting_selection'; a.paymentOrder = null; a.showOnlySelected = false; a.packageIncluded = 5; a.extraPhotoPrice = 1; a.extrasEnabled = true; a.watermarkEnabled = true; }); } })();\n`;
    await route.fulfill({ response: resp, body });
  });
}

test.describe('Validação Rigorosa das Correções do Usuário', () => {

  test('1. Botão Topbar "Concluir Seleção" no PC (1280px) não fica espremido em círculo 36px', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.addInitScript(() => {
      try { localStorage.clear(); } catch (e) {}
    });
    await forcePhase1SelectionDataJs(page);

    await page.goto(`${BASE_URL}/galeria?album=teste-definitivo&preview=1`);
    await page.waitForTimeout(600);

    const btnFinish = page.locator('#btn-finish-selection-top');
    await expect(btnFinish).toBeVisible();

    const btnBox = await btnFinish.boundingBox();
    expect(btnBox).not.toBeNull();
    expect(btnBox.width).toBeGreaterThanOrEqual(130);
    expect(btnBox.height).toBeGreaterThanOrEqual(36);

    const labelEl = btnFinish.locator('.btn-label');
    await expect(labelEl).toBeVisible();
    await expect(labelEl).toContainText(/Seleção concluída|Concluir seleção/);
  });

  test('2. Alternância de Marca d\'Água no Painel Admin (Texto <-> Logo) não reverte para Texto', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${BASE_URL}/admin.html?local=1`);
    await page.waitForTimeout(400);

    const gate = page.locator('#auth-gate');
    if (await gate.isVisible()) {
      const btnLocal = page.locator('#btn-enter-local');
      if (await btnLocal.isVisible()) await btnLocal.click();
    }
    await expect(gate).toBeHidden();

    const firstAlbumBtn = page.locator('[data-sidebar-album-id]').first();
    await expect(firstAlbumBtn).toBeVisible();
    await firstAlbumBtn.click();
    await page.waitForTimeout(400);

    await page.locator('[data-alb-subtab="protection"]').click();
    await page.waitForTimeout(400);

    // Garante que proteção com marca d'água está ativada mesmo se o 1º álbum de produção estiver em Fase 2 sem marca d'água
    const wmToggle = page.locator('#sw-alb-wm-enabled');
    if (!(await wmToggle.isChecked())) {
      await page.locator('label.cms-switch:has(#sw-alb-wm-enabled)').click();
      await page.waitForTimeout(300);
    }

    const btnImageMode = page.locator('[data-wm-mode="image"]');
    const btnTextMode = page.locator('[data-wm-mode="text"]');
    await expect(btnImageMode).toBeVisible();
    await expect(btnTextMode).toBeVisible();

    await btnTextMode.click();
    await page.waitForTimeout(400);
    await expect(btnTextMode).toHaveClass(/active/);
    await expect(page.locator('#wm-text-input')).toBeVisible();

    await btnImageMode.click();
    await page.waitForTimeout(400);

    await expect(btnImageMode).toHaveClass(/active/);
    await expect(page.locator('.alb-wm-thumb-box')).toBeVisible();
  });

  test('3. Confirmação de Zero Álbuns de Teste Residuais em SITE_DATA', async ({ page }) => {
    await page.goto(`${BASE_URL}/admin.html?local=1`);
    await page.waitForTimeout(500);

    const clientAlbums = await page.evaluate(() => window.SITE_DATA?.clientAlbums || []);
    expect(clientAlbums.length).toBeGreaterThanOrEqual(1);
    expect(clientAlbums.some(a => a.id && a.id.startsWith('alb_demo_'))).toBe(false);
  });

  test('4. Troca de Capa em Design & Capa atualiza o preview ao vivo e não trava/reverte', async ({ page }) => {
    test.setTimeout(60000);
    await page.setViewportSize({ width: 1366, height: 860 });
    await page.goto(`${BASE_URL}/admin.html?local=1`);
    await page.waitForTimeout(400);

    const gate = page.locator('#auth-gate');
    if (await gate.isVisible()) {
      const btnLocal = page.locator('#btn-enter-local');
      if (await btnLocal.isVisible()) await btnLocal.click();
    }
    await expect(gate).toBeHidden();

    await page.locator('#tab-btn-albums').click();
    await page.waitForTimeout(300);

    const firstAlbumBtn = page.locator('.sidebar-album-item[data-sidebar-album-id]').first();
    await firstAlbumBtn.click();
    await page.waitForTimeout(500);

    await page.locator('[data-alb-subtab="design"]').click();
    await page.waitForTimeout(500);

    const iframe = page.frameLocator('#cms-preview-iframe');

    for (const cover of ['centro', 'rotulo', 'romance', 'classico']) {
      await page.locator(`.pix-choice-item[data-design-cover="${cover}"]`).click();
      await expect(page.locator(`.pix-choice-item[data-design-cover="${cover}"]`)).toHaveClass(/active/);
      await expect(iframe.locator('#delivery-hero')).toHaveAttribute('data-cover', cover, { timeout: 3000 });
    }

    await page.locator('[data-alb-subtab="protection"]').click();
    await page.waitForTimeout(1000);
    await expect(iframe.locator('#delivery-hero')).toHaveAttribute('data-cover', 'classico');
  });

  test('5. Pagamento Mercado Pago fecha o modal automaticamente ao aprovar e sincroniza observações', async ({ page }) => {
    const fs = require('fs');
    const path = require('path');
    const dataTxt = fs.readFileSync(path.join(process.cwd(), 'assets/js/data.js'), 'utf8');
    const albumMatch = dataTxt.match(/"clientAlbums":\s*\[\s*\{[\s\S]*?"id":\s*"(alb_[^"]+)"/);
    const targetAlbumId = albumMatch ? albumMatch[1] : 'alb_1794784967762';

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.addInitScript(() => {
      try { localStorage.clear(); } catch (e) {}
    });
    await forcePhase1SelectionDataJs(page);

    const selectionPosts = [];
    let paymentPollCount = 0;

    await page.route('**/api/checkout**', async route => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: true,
          paymentId: '99887766',
          amount: 1,
          pixCopyPaste: '00020101021226830014br.gov.bcb.pix0136mock-pix-payload-5204000053039865802BR5910Carly6009Fortaleza62070503***6304ABCD',
          pixQrBase64: '',
          checkoutUrl: 'https://www.mercadopago.com.br/checkout/v1/redirect?pref_id=mock-pref'
        })
      });
    });

    await page.route('**/api/payments**', async route => {
      paymentPollCount += 1;
      const isApproved = paymentPollCount >= 2;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          payments: [{
            id: '99887766',
            status: isApproved ? 'approved' : 'pending',
            amount: 1,
            paidAt: new Date().toISOString(),
            paymentMethod: 'pix',
            albumId: targetAlbumId,
            albumSlug: 'teste-definitivo',
            extraCount: 1,
            selectedIds: [],
            photoComments: {}
          }]
        })
      });
    });

    await page.route('**/api/selection**', async route => {
      if (route.request().method() === 'POST') {
        const body = route.request().postDataJSON();
        selectionPosts.push(body);
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ok: true, status: body.status || 'selection_paid' })
        });
      } else {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ok: false })
        });
      }
    });

    await page.goto(`${BASE_URL}/galeria?album=teste-definitivo&preview=1&mockCloud=1`);
    await page.waitForTimeout(700);

    // Abre Lightbox na 1ª foto e salva uma observação
    await page.locator('.masonry-tile .masonry-img-btn').first().click();
    await expect(page.locator('#gal-lightbox')).toBeVisible();
    await page.locator('#lb-comment-input').fill('Tratamento suave na pele, por favor!');
    await page.locator('#lb-save-comment').click();
    await page.waitForTimeout(250);
    await page.locator('#lb-close').click();

    // Seleciona 6 fotos para gerar 1 extra (franquia = 5)
    const hearts = page.locator('.masonry-tile .tile-heart-btn');
    const count = await hearts.count();
    for (let i = 0; i < Math.min(6, count); i++) {
      const active = await hearts.nth(i).evaluate(el => el.classList.contains('active'));
      if (!active) await hearts.nth(i).click();
    }

    // Abre Checkout -> seleciona aba Mercado Pago -> verifica polling
    await page.locator('#btn-finish-selection-top').click();
    const chkDialog = page.locator('#checkout-dialog');
    await expect(chkDialog).toBeVisible();
    await expect(page.locator('.pay-tab[data-pay-tab="direct"]')).toHaveClass(/active/);
    await page.locator('.pay-tab[data-pay-tab="mp"]').click();
    await expect(page.locator('#mp-poll-status')).toBeVisible();

    // Polling a cada 3s detecta approved -> fecha modal automaticamente e exibe banner verde
    await expect(chkDialog).not.toBeVisible({ timeout: 9000 });
    await expect(page.locator('#proofing-locked-wrap')).toBeVisible();
    await expect(page.locator('#proofing-locked-banner')).toContainText(/Pagamento.*aprovado|libera/i);
    await expect(page.locator('#gal-toast')).toBeVisible();

    const finalPost = selectionPosts[selectionPosts.length - 1];
    expect(finalPost).toBeTruthy();
    expect(Object.values(finalPost.photoComments || {})).toContain('Tratamento suave na pele, por favor!');
  });

  test('6. Comentários de fotos do cliente sincronizam e aparecem no Painel Admin', async ({ page }) => {
    const fs = require('fs');
    const path = require('path');
    const dataTxt = fs.readFileSync(path.join(process.cwd(), 'assets/js/data.js'), 'utf8');
    const idMatch = dataTxt.match(/"id":\s*"(ph_[^"]+)"/);
    const targetPhotoId = idMatch ? idMatch[1] : 'ph_1794449607242_0';
    const albumMatch = dataTxt.match(/"clientAlbums":\s*\[\s*\{[\s\S]*?"id":\s*"(alb_[^"]+)"[\s\S]*?"slug":\s*"([^"]+)"/);
    const targetAlbumId = albumMatch ? albumMatch[1] : 'alb_1794449405990';
    const targetSlug = albumMatch ? albumMatch[2] : 'teste-definitivo';

    await page.setViewportSize({ width: 1280, height: 860 });

    const photoNote = 'Quero esta foto em preto e branco!';

    await page.route('**/api/selection**', async route => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: true,
          selections: [{
            id: 'sel_mock_note',
            albumId: targetAlbumId,
            slug: targetSlug,
            status: 'selection_paid',
            draftOnly: true,
            selectedIds: [],
            photoComments: { [targetPhotoId]: photoNote }
          }]
        })
      });
    });

    await page.route('**/api/payments**', async route => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: true,
          payments: []
        })
      });
    });

    await page.goto(`${BASE_URL}/admin?local=1&mockCloud=1`);
    await page.waitForTimeout(500);

    const gate = page.locator('#auth-gate');
    if (await gate.isVisible()) {
      const btnLocal = page.locator('#btn-enter-local');
      if (await btnLocal.isVisible()) await btnLocal.click();
    }
    await expect(gate).toBeHidden();

    await page.locator('#tab-btn-albums').click();
    await page.waitForTimeout(300);
    await page.locator('.sidebar-album-item[data-sidebar-album-id]').first().click();
    await page.waitForTimeout(400);

    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.waitForTimeout(600);

    await page.locator('[data-alb-subtab="photos"]').click();
    await page.waitForTimeout(400);

    await expect(page.locator('#panel-albums')).toContainText(photoNote);
    await expect(page.locator('.alb-notes-clean-list')).toContainText(photoNote);
    await expect(page.locator('.alb-thumb-note-badge').first()).toBeVisible();
  });

  test('7. Fotos selecionadas no banner pago + filtro "Só Escolhidas" sincronizado (Admin + Site)', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 860 });

    await page.route('**/api/selection**', async route => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, selections: [] })
      });
    });
    await page.route('**/api/payments**', async route => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, payments: [] })
      });
    });

    await page.route('**/assets/js/data.js*', async route => {
      const resp = await route.fetch();
      let body = await resp.text();
      body += `\n;(function(){
        if (window.SITE_DATA && Array.isArray(window.SITE_DATA.clientAlbums)) {
          const alb = window.SITE_DATA.clientAlbums.find(a => a.slug === 'teste-definitivo') || window.SITE_DATA.clientAlbums[0];
          if (alb && Array.isArray(alb.photos) && alb.photos.length >= 3) {
            alb.slug = 'teste-definitivo';
            alb.phase = 'proofing';
            alb.selectionLocked = true;
            alb.status = 'selection_paid';
            alb.selectedIds = [alb.photos[0].id, alb.photos[1].id];
            alb.showOnlySelected = false;
            alb.paymentOrder = { id: 'PAY-TEST-7', method: 'Pix Direto', status: 'approved', extraCount: 1, totalAmount: 1 };
          }
        }
      })();\n`;
      await route.fulfill({ response: resp, body });
    });

    await page.goto(`${BASE_URL}/admin?local=1&mockCloud=1`);
    await page.waitForTimeout(500);
    const btnLocal = page.locator('#btn-enter-local');
    if (await btnLocal.isVisible()) await btnLocal.click();

    await page.locator('#tab-btn-albums').click();
    await page.waitForTimeout(300);

    // Banner pago mostra miniaturas das 2 fotos selecionadas
    const paidBanner = page.locator('.alb-paid-alert-banner');
    await expect(paidBanner).toBeVisible();
    await expect(paidBanner.locator('.alb-paid-selected-chip')).toHaveCount(2);

    const allCardsCount = await page.locator('.alb-adm-photo-card').count();
    expect(allCardsCount).toBeGreaterThan(2);

    // Ativa filtro "Só Escolhidas" no banner ou barra Lightroom
    await paidBanner.locator('.js-toggle-only-selected').click();
    await page.waitForTimeout(300);

    await expect(page.locator('.alb-adm-photo-card')).toHaveCount(2);
    await expect(page.locator('.alb-only-sel-banner')).toBeVisible();

    // Abre a galeria no mesmo navegador e verifica filtro refletido + miniaturas no banner travado
    await page.goto(`${BASE_URL}/galeria?album=teste-definitivo&preview=1`);
    await page.waitForTimeout(600);

    await expect(page.locator('#proofing-locked-banner .locked-selected-chip')).toHaveCount(2);
    await expect(page.locator('.masonry-tile')).toHaveCount(2);
  });

  test('8. Pop-up de confirmação ao excluir foto selecionada pelo cliente', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 860 });

    await page.route('**/api/selection**', async route => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, selections: [] }) });
    });
    await page.route('**/api/payments**', async route => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, payments: [] }) });
    });

    await page.route('**/assets/js/data.js*', async route => {
      const resp = await route.fetch();
      let body = await resp.text();
      body += `\n;(function(){
        if (window.SITE_DATA && Array.isArray(window.SITE_DATA.clientAlbums)) {
          const alb = window.SITE_DATA.clientAlbums.find(a => a.slug === 'teste-definitivo') || window.SITE_DATA.clientAlbums[0];
          if (alb && Array.isArray(alb.photos) && alb.photos.length >= 3) {
            alb.slug = 'teste-definitivo';
            alb.phase = 'proofing';
            alb.selectionLocked = false;
            alb.status = 'awaiting_selection';
            alb.selectedIds = [alb.photos[0].id];
            alb.showOnlySelected = false;
          }
        }
      })();\n`;
      await route.fulfill({ response: resp, body });
    });

    await page.goto(`${BASE_URL}/admin?local=1&mockCloud=1`);
    await page.waitForTimeout(500);
    const btnLocal = page.locator('#btn-enter-local');
    if (await btnLocal.isVisible()) await btnLocal.click();

    await page.locator('#tab-btn-albums').click();
    await page.waitForTimeout(300);

    const initialCount = await page.locator('.alb-adm-photo-card').count();
    expect(initialCount).toBeGreaterThanOrEqual(3);

    // Tenta excluir a 1ª foto (selecionada pelo cliente) -> abre popup
    await page.locator('.alb-adm-photo-card').first().locator('.js-del-alb-photo').click();
    const confirmDlg = page.locator('#alb-confirm-del-dialog');
    await expect(confirmDlg).toBeVisible();

    // Cancela -> foto permanece intacta
    await page.locator('#btn-cancel-del-sel-photo').click();
    await expect(confirmDlg).not.toBeVisible();
    await expect(page.locator('.alb-adm-photo-card')).toHaveCount(initialCount);

    // Tenta excluir novamente e confirma -> foto é removida
    await page.locator('.alb-adm-photo-card').first().locator('.js-del-alb-photo').click();
    await expect(confirmDlg).toBeVisible();
    await page.locator('#btn-confirm-del-sel-photo').click();
    await expect(confirmDlg).not.toBeVisible();
    await expect(page.locator('.alb-adm-photo-card')).toHaveCount(initialCount - 1);

    // Excluir foto NÃO selecionada (última) -> remove direto sem abrir popup
    await page.locator('.alb-adm-photo-card').last().locator('.js-del-alb-photo').click();
    await expect(confirmDlg).not.toBeVisible();
    await expect(page.locator('.alb-adm-photo-card')).toHaveCount(initialCount - 2);
  });

  test('9. Botão "Avaliar no Google" visível apenas na Fase 2 (Entrega Final em Alta)', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });

    // Fase 1: proofing -> CTAs do Google ocultos
    await forcePhase1SelectionDataJs(page);
    await page.goto(`${BASE_URL}/galeria?album=teste-definitivo&preview=1`);
    await page.waitForTimeout(500);
    await expect(page.locator('#btn-delivery-google-review')).toBeHidden();
    await expect(page.locator('#delivery-google-review-box')).toBeHidden();

    // Fase 2: delivery -> CTAs do Google visíveis com URL oficial de avaliação
    await page.unroute('**/assets/js/data.js*');
    await page.route('**/assets/js/data.js*', async route => {
      const resp = await route.fetch();
      let body = await resp.text();
      body += `\n;(function(){
        if (window.SITE_DATA && Array.isArray(window.SITE_DATA.clientAlbums)) {
          window.SITE_DATA.clientAlbums.forEach((a, i) => {
            if (i === 0) a.slug = 'teste-definitivo';
            a.phase = 'delivery';
          });
        }
      })();\n`;
      await route.fulfill({ response: resp, body });
    });

    await page.goto(`${BASE_URL}/galeria?album=teste-definitivo&preview=1`);
    await page.waitForTimeout(500);

    const topBtn = page.locator('#btn-delivery-google-review');
    const cardBtn = page.locator('#btn-delivery-google-review-cta');
    const expectedReviewUrl = 'https://search.google.com/local/writereview?placeid=ChIJjZQfEEERvikRuXdgNX7jr3s';
    await expect(topBtn).toBeVisible();
    await expect(cardBtn).toBeVisible();
    await expect(topBtn).toHaveAttribute('target', '_blank');
    await expect(topBtn).toHaveAttribute('href', expectedReviewUrl);
    await expect(cardBtn).toHaveAttribute('href', expectedReviewUrl);
  });

  test('10. Excluir álbum e recriar com o mesmo nome não puxa pagamento nem comentários do álbum excluído', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 860 });

    const oldDeletedComment = 'Comentário antigo do álbum que já foi excluído!';
    await page.route('**/api/selection**', async route => {
      if (route.request().method() === 'POST') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ok: true, purged: true })
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: true,
          selections: [{
            id: 'PIX-OLD-999',
            albumId: 'alb_1700000000000',
            slug: 'ensaio-recriado',
            status: 'selection_paid',
            method: 'direct_pix',
            totalAmount: 50,
            extraCount: 2,
            selectedIds: ['ph_old_1', 'ph_old_2'],
            photoComments: { ph_old_1: oldDeletedComment },
            draftOnly: false,
            updatedAt: '2025-01-01T10:00:00.000Z'
          }]
        })
      });
    });

    await page.route('**/api/payments**', async route => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: true,
          payments: [{
            id: '999000111',
            status: 'approved',
            amount: 50,
            paidAt: '2025-01-01T10:00:00.000Z',
            paymentMethod: 'pix',
            albumId: 'alb_1700000000000',
            albumSlug: 'ensaio-recriado',
            extraCount: 2,
            selectedIds: ['ph_old_1', 'ph_old_2'],
            photoComments: { ph_old_1: oldDeletedComment }
          }]
        })
      });
    });

    await page.goto(`${BASE_URL}/admin?local=1&mockCloud=1`);
    await page.waitForTimeout(500);
    const btnLocal = page.locator('#btn-enter-local');
    if (await btnLocal.isVisible()) await btnLocal.click();

    await page.locator('#tab-btn-albums').click();
    await page.waitForTimeout(300);

    // Cria novo álbum com o MESMO nome/slug do álbum antigo excluído
    await page.locator('#btn-sidebar-new-album').click();
    await page.locator('#quick-alb-client-input').fill('Ensaio Recriado');
    await page.locator('#quick-alb-pkg-input').fill('15');
    await page.locator('#btn-confirm-quick-create').click();
    await page.waitForTimeout(400);

    // Força sincronização na nuvem (que retorna registros antigos do slug 'ensaio-recriado')
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.waitForTimeout(600);

    // Garante que status segue limpo e nenhum pagamento/comentário antigo vazou
    await expect(page.locator('.alb-studio-title')).toHaveText('Ensaio Recriado');
    await expect(page.locator('.alb-studio-header .alb-status-tag')).toHaveText('Em Seleção');
    await expect(page.locator('.alb-paid-alert-banner')).toHaveCount(0);
    await expect(page.locator('.alb-pix-alert-banner:not([hidden])')).toHaveCount(0);
    await expect(page.locator('#panel-albums')).not.toContainText(oldDeletedComment);
  });

  test('11. Auto-cura base64 preso no IndexedDB quando a foto já foi publicada na nuvem', async ({ page }) => {
    await page.goto(`${BASE_URL}/admin?local=1&mockCloud=1`);
    await page.waitForTimeout(300);

    const expectedUrl = await page.evaluate(async () => {
      const targetAlb = window.SITE_DATA.clientAlbums[0];
      const firstPhoto = targetAlb.photos[0];
      const cmsVerMs = Date.parse(window.SITE_DATA.cmsVersion || '') || Date.now();
      const fakeBase64 = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA==';

      const seededState = await window.AlbumsStore.loadState();
      const localAlb = seededState.albums.find((a) => a.id === targetAlb.id);
      localAlb.coverSrc = fakeBase64;
      localAlb.photos[0].originalSrc = fakeBase64;
      // Simula digitação pós-publicação tornando updatedAt local maior que cmsVersion da nuvem
      await window.AlbumsStore.saveState(seededState, {
        updatedAtOverride: cmsVerMs + 60000,
        silent: true
      });
      return firstPhoto.originalSrc;
    });

    // Simula F5 no navegador: SITE_DATA volta limpo da nuvem, enquanto IndexedDB ainda tem base64
    await page.reload();
    await page.waitForTimeout(400);

    const healed = await page.evaluate(async () => {
      const targetAlb = window.SITE_DATA.clientAlbums[0];
      const reloaded = await window.AlbumsStore.loadState();
      const healedAlb = reloaded.albums.find((a) => a.id === targetAlb.id);
      return {
        actualPhotoSrc: healedAlb.photos[0].originalSrc,
        actualCoverSrc: healedAlb.coverSrc
      };
    });

    expect(healed.actualPhotoSrc).toBe(expectedUrl);
    expect(healed.actualPhotoSrc.startsWith('data:')).toBe(false);
    expect(healed.actualCoverSrc.startsWith('data:')).toBe(false);
  });

  test('12. Remove álbuns antigos excluídos em outro PC e preserva álbuns locais novos', async ({ page }) => {
    await page.goto(`${BASE_URL}/admin?local=1&mockCloud=1`);
    await page.waitForTimeout(300);

    const result = await page.evaluate(async () => {
      const cmsVerMs = Date.parse(window.SITE_DATA.cmsVersion || '') || Date.now();
      const state = await window.AlbumsStore.loadState();

      // Álbum antigo (sem base64, createdAt <= cmsVersion, mesmo com updatedAt poluído > cmsVersion) ausente do SITE_DATA -> deve ser podado
      state.albums.push({
        id: 'alb_stale_deleted_1',
        slug: 'stale-deleted',
        clientName: 'Teste Excluído Outro PC',
        title: 'Teste Excluído',
        phase: 'proofing',
        updatedAt: cmsVerMs + 90000,
        createdAt: new Date(cmsVerMs - 10000).toISOString(),
        photos: [{ id: 'ph_stale_1', filename: '01.jpg', originalSrc: 'assets/images/uploads/fake.jpg' }]
      });

      // Álbum novo local ainda não publicado (updatedAt > cmsVersion) -> deve permanecer
      state.albums.push({
        id: 'alb_brand_new_local_1',
        slug: 'brand-new-local',
        clientName: 'Novo Rascunho Local',
        title: 'Novo Rascunho',
        phase: 'proofing',
        updatedAt: cmsVerMs + 60000,
        createdAt: new Date(cmsVerMs + 60000).toISOString(),
        photos: []
      });

      // Grava direto no IndexedDB preservando updatedAt antigo do álbum podado
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open('instantes_carly_albums_db_v2', 1);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      await new Promise((resolve, reject) => {
        const tx = db.transaction('albums_state', 'readwrite');
        tx.objectStore('albums_state').put(state, 'studio_albums_root');
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error);
      });

      const synced = await window.AlbumsStore.loadState();
      return {
        hasStale: synced.albums.some((a) => a.id === 'alb_stale_deleted_1'),
        hasBrandNew: synced.albums.some((a) => a.id === 'alb_brand_new_local_1')
      };
    });

    expect(result.hasStale).toBe(false);
    expect(result.hasBrandNew).toBe(true);
  });

  test('13. Digitação em Pacote & Senhas atualiza preview sem reconstruir a grade e applyPublishedState limpa base64', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 860 });
    await page.route('**/api/selection**', async route => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, selections: [] }) });
    });
    await page.route('**/api/payments**', async route => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, payments: [] }) });
    });

    await page.goto(`${BASE_URL}/admin?local=1&mockCloud=1`);
    await page.waitForTimeout(400);
    const btnLocal = page.locator('#btn-enter-local');
    if (await btnLocal.isVisible()) await btnLocal.click();

    await page.locator('#tab-btn-albums').click();
    await page.waitForTimeout(300);
    await page.locator('.sidebar-album-item[data-sidebar-album-id]').first().click();
    await page.waitForTimeout(500);

    // Garante que estamos na Fase 2 (ou com preview carregado com grade) e na sub-aba Pacote & Senhas
    await page.locator('[data-alb-subtab="settings"]').click();
    await page.waitForTimeout(500);

    const iframeEl = page.locator('#cms-preview-iframe');
    const frame = page.frameLocator('#cms-preview-iframe');
    await expect(frame.locator('.masonry-tile').first()).toBeVisible({ timeout: 10000 });

    // Marca o nó DOM da primeira miniatura para comprovar que não foi destruído durante a digitação
    const markerSet = await iframeEl.evaluate((ifr) => {
      const tile = ifr.contentDocument?.querySelector('.masonry-tile');
      if (!tile) return false;
      tile.__keepAliveMarker = 'survived-live-typing';
      return true;
    });
    expect(markerSet).toBe(true);

    const titleInput = page.locator('#alb-in-title');
    await titleInput.fill('Ensaio Sem Travamento 2026');
    await page.waitForTimeout(250);

    await expect(frame.locator('#delivery-hero-title')).toHaveText('Ensaio Sem Travamento 2026');

    const markerSurvived = await iframeEl.evaluate((ifr) => {
      const tile = ifr.contentDocument?.querySelector('.masonry-tile');
      return tile?.__keepAliveMarker === 'survived-live-typing';
    });
    expect(markerSurvived).toBe(true);

    // Testa AlbumsAdmin.applyPublishedState atualizando a memória ativa com URLs limpas
    const cleanedInMemory = await page.evaluate(async () => {
      const st = window.AlbumsAdmin.getState();
      const alb = st.albums[0];
      const cleanCopy = JSON.parse(JSON.stringify(st.albums));
      cleanCopy[0].photos[0].originalSrc = 'assets/images/uploads/clean-after-publish.jpg';
      alb.photos[0].originalSrc = 'data:image/jpeg;base64,/9j/dirty';
      await window.AlbumsAdmin.applyPublishedState(cleanCopy, st.watermarkConfig, st.paymentConfig, Date.now());
      return window.AlbumsAdmin.getState().albums[0].photos[0].originalSrc;
    });
    expect(cleanedInMemory).toBe('assets/images/uploads/clean-after-publish.jpg');
  });

  test('14. Modo econômico exclusivo para Safari/iOS renderiza em lotes de 24 e gera provas blob sob demanda', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    // Abre explicitamente o álbum de 290 fotos em Fase 1 (proofing) para validar provas blob sob demanda
    await page.goto(`${BASE_URL}/galeria?id=alb_1797188312944&preview=1&safariMode=1`);

    const tiles = page.locator('#gallery-grid .masonry-tile');
    await expect(tiles.first()).toBeVisible({ timeout: 10000 });

    // Renderiza apenas o primeiro lote (24) em vez das 290 fotos de uma vez
    const initialCount = await tiles.count();
    expect(initialCount).toBe(24);

    // A primeira miniatura visível recebe Blob URL protegida (não base64 data:image/jpeg)
    const firstImg = tiles.first().locator('img.tile-base-img');
    await expect(firstImg).toHaveAttribute('src', /^blob:/, { timeout: 10000 });

    const loadMoreBtn = page.locator('#safari-load-more-btn');
    await expect(loadMoreBtn).toBeVisible();
    await loadMoreBtn.scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);

    // Ao rolar, o IntersectionObserver já carrega o próximo lote (ou clica no botão se ainda estiver em 24)
    if (await tiles.count() <= 24 && await loadMoreBtn.isVisible()) {
      await loadMoreBtn.click({ timeout: 3000 }).catch(() => {});
      await page.waitForTimeout(250);
    }
    await expect.poll(async () => tiles.count(), { timeout: 5000 }).toBeGreaterThan(24);

    // Lightbox abre a prova em Blob URL e fita deslizante limitada (<= 25 miniaturas)
    await tiles.first().locator('.js-open-lb').click();
    await expect(page.locator('#gal-lightbox')).toBeVisible();
    await expect(page.locator('#lb-img')).toHaveAttribute('src', /^blob:/, { timeout: 10000 });
    const stripCount = await page.locator('#lb-filmstrip .lb-strip-thumb').count();
    expect(stripCount).toBeLessThanOrEqual(25);
    expect(stripCount).toBeGreaterThan(0);
  });

  test('15. Chrome/Desktop mantém caminho normal sem paginação Safari', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${BASE_URL}/galeria?id=ponte-dos-ingleses-jouve&preview=1`);

    const tiles = page.locator('#gallery-grid .masonry-tile');
    await expect(tiles.first()).toBeVisible({ timeout: 10000 });
    await expect(page.locator('#safari-load-more-wrap')).toHaveCount(0);
  });

  test('16. Novo álbum publicado na nuvem aparece no topo (índice 0) mesmo com álbuns antigos no IndexedDB', async ({ page }) => {
    await page.goto(`${BASE_URL}/admin?local=1&mockCloud=1`);
    await page.waitForTimeout(300);

    const orderResult = await page.evaluate(async () => {
      const state = await window.AlbumsStore.loadState();
      // Remove o primeiro álbum da nuvem do IndexedDB local para simular outro PC que ainda não o tinha
      const newestCloudAlb = window.SITE_DATA.clientAlbums[0];
      state.albums = state.albums.filter((a) => a.id !== newestCloudAlb.id);
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open('instantes_carly_albums_db_v2', 1);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      await new Promise((resolve, reject) => {
        const tx = db.transaction('albums_state', 'readwrite');
        tx.objectStore('albums_state').put(state, 'studio_albums_root');
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error);
      });

      const reloaded = await window.AlbumsStore.loadState();
      return {
        expectedFirstId: newestCloudAlb.id,
        actualFirstId: reloaded.albums[0]?.id
      };
    });

    expect(orderResult.actualFirstId).toBe(orderResult.expectedFirstId);
  });

  test('17. Auto-cura URLs mortas de uploads no cache local mesmo com updatedAt local maior que cmsVersion', async ({ page }) => {
    await page.goto(`${BASE_URL}/admin?local=1&mockCloud=1`);
    await page.waitForTimeout(300);

    const expected = await page.evaluate(async () => {
      const targetAlb = window.SITE_DATA.clientAlbums.find((a) => a.slug === 'formanda') || window.SITE_DATA.clientAlbums[0];
      const liveCover = targetAlb.coverSrc;
      const liveFirstSrc = targetAlb.photos[0].originalSrc;
      const cmsVerMs = Date.parse(window.SITE_DATA.cmsVersion || '') || Date.now();
      const deadUrl = 'assets/images/uploads/foto-20261218201808-01.jpg';

      const st = await window.AlbumsStore.loadState();
      const localAlb = st.albums.find((a) => a.id === targetAlb.id);
      localAlb.coverSrc = deadUrl;
      localAlb.photos[0].originalSrc = deadUrl;
      await window.AlbumsStore.saveState(st, {
        updatedAtOverride: cmsVerMs + 60000,
        touchedAlbumId: localAlb.id,
        silent: true
      });
      return { id: targetAlb.id, liveCover, liveFirstSrc, deadUrl };
    });

    await page.reload();
    await page.waitForTimeout(400);

    const healed = await page.evaluate(async (id) => {
      const st = await window.AlbumsStore.loadState();
      const alb = st.albums.find((a) => a.id === id);
      return {
        coverSrc: alb.coverSrc,
        firstPhotoSrc: alb.photos[0].originalSrc
      };
    }, expected.id);

    expect(healed.coverSrc).not.toBe(expected.deadUrl);
    expect(healed.firstPhotoSrc).not.toBe(expected.deadUrl);
    expect(healed.firstPhotoSrc).toBe(expected.liveFirstSrc);
  });

  test('18. saveState com touchedAlbumId altera updatedAt apenas do álbum editado', async ({ page }) => {
    await page.goto(`${BASE_URL}/admin?local=1&mockCloud=1`);
    await page.waitForTimeout(300);

    const res = await page.evaluate(async () => {
      const st = await window.AlbumsStore.loadState();
      const alb0 = st.albums[0];
      const alb1 = st.albums[1];
      alb0.updatedAt = 1000;
      alb1.updatedAt = 2000;
      await window.AlbumsStore.saveState(st, {
        updatedAtOverride: 5555,
        touchedAlbumId: alb0.id,
        silent: true
      });
      return {
        alb0UpdatedAt: alb0.updatedAt,
        alb1UpdatedAt: alb1.updatedAt
      };
    });

    expect(res.alb0UpdatedAt).toBe(5555);
    expect(res.alb1UpdatedAt).toBe(2000);
  });

  test('19. Dois álbuns com o mesmo slug não se sobrescrevem no F5, cura duplicata e /galeria?id=mirela abre o mais novo sem senha', async ({ page }) => {
    await page.goto(`${BASE_URL}/admin?local=1&mockCloud=1`);
    await page.waitForTimeout(300);

    // Simula IndexedDB já corrompido com duas cópias do álbum antigo (alb_1797188312944, 290 fotos)
    await page.evaluate(async () => {
      const st = await window.AlbumsStore.loadState();
      const oldMirela = window.SITE_DATA.clientAlbums.find((a) => a.id === 'alb_1797188312944');
      if (oldMirela) {
        st.albums = [
          JSON.parse(JSON.stringify(oldMirela)),
          JSON.parse(JSON.stringify(oldMirela)),
          ...st.albums.filter((a) => a.slug !== 'mirela')
        ];
        const db = await new Promise((resolve, reject) => {
          const req = indexedDB.open('instantes_carly_albums_db_v2', 1);
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
        await new Promise((resolve, reject) => {
          const tx = db.transaction('albums_state', 'readwrite');
          tx.objectStore('albums_state').put(st, 'studio_albums_root');
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => reject(tx.error);
        });
      }
    });

    await page.reload();
    await page.waitForTimeout(400);

    const check = await page.evaluate(async () => {
      const st = await window.AlbumsStore.loadState();
      const mirelas = st.albums.filter((a) => a.slug === 'mirela');
      const ids = st.albums.map((a) => a.id);
      return {
        firstId: st.albums[0]?.id,
        firstPhotosCount: (st.albums[0]?.photos || []).length,
        mirelaIds: mirelas.map((a) => a.id),
        hasDuplicateIds: new Set(ids).size !== ids.length
      };
    });

    expect(check.hasDuplicateIds).toBe(false);
    expect(check.firstId).toBe('alb_1797870130638');
    expect(check.firstPhotosCount).toBe(50);
    expect(check.mirelaIds).toContain('alb_1797870130638');
    expect(check.mirelaIds).toContain('alb_1797188312944');

    // Abrindo o link público /galeria?id=mirela, deve abrir o álbum novo (50 fotos, sem senha) direto!
    await page.goto(`${BASE_URL}/galeria?id=mirela`);
    await expect(page.locator('#pw-gate-view')).toBeHidden({ timeout: 5000 });
    await expect(page.locator('#album-view')).toBeVisible({ timeout: 10000 });
    await expect(page.locator('#toolbar-count-label')).toContainText('50');
  });

  test('20. Criar novo álbum com nome repetido gera slug único (mirela-2) automaticamente', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.goto(`${BASE_URL}/admin?local=1&mockCloud=1`);
    await page.waitForTimeout(400);
    const btnLocal = page.locator('#btn-enter-local');
    if (await btnLocal.isVisible()) await btnLocal.click();

    await page.locator('#tab-btn-albums').click();
    await page.waitForTimeout(300);
    await page.locator('#btn-sidebar-new-album').click();
    await page.locator('#quick-alb-client-input').fill('Mirela');
    await page.locator('#quick-alb-pkg-input').fill('20');
    await page.locator('#btn-confirm-quick-create').click();
    await page.waitForTimeout(400);

    const createdSlug = await page.evaluate(() => window.AlbumsAdmin.getState().albums[0]?.slug);
    expect(createdSlug).toBe('mirela-2');
  });

});
