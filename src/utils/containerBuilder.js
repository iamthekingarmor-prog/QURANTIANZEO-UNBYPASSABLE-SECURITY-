/**
 * Utility to build a message payload composed of an embed and components (buttons/selects).
 * Returns { embeds: [...], components: [...] } which you can pass to reply/editReply/update.
 *
 * Note: Discord renders components below the embed (they cannot be embedded into the Embed object).
 */

const { ActionRowBuilder } = require('discord.js');

function containerBuilder({ embed = null, buttons = [], selectMenus = [] } = {}) {
  const components = [];

  // If there are button components, put them in one ActionRow (or multiple if requested)
  if (buttons && buttons.length) {
    // Accept either arrays of groups or a flat array
    // If array items are Builders, add them to a single row; if an item is an array, create a row per sub-array
    // Normalize: if first element is an array => treat as multiple rows
    if (Array.isArray(buttons[0])) {
      for (const rowBtns of buttons) {
        components.push(new ActionRowBuilder().addComponents(...rowBtns));
      }
    } else {
      components.push(new ActionRowBuilder().addComponents(...buttons));
    }
  }

  // For select menus, create a row per select (common practice)
  if (selectMenus && selectMenus.length) {
    for (const menu of selectMenus) {
      components.push(new ActionRowBuilder().addComponents(menu));
    }
  }

  return {
    embeds: embed ? [embed] : [],
    components
  };
}

module.exports = { containerBuilder };
