/**
 * Slash command 'help' that uses the containerBuilder helper.
 * - Builds an embed
 * - Builds a select menu (category selector)
 * - Builds navigation / close buttons
 * - Sends using containerBuilder and handles component interactions with collectors
 */

const {
  SlashCommandBuilder,
  EmbedBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  ComponentType
} = require('discord.js');

const { containerBuilder } = require('../utils/containerBuilder');

module.exports = {
  data: new SlashCommandBuilder().setName('help').setDescription('Show the help menu'),
  async execute(interaction) {
    // Base embed
    const baseEmbed = new EmbedBuilder()
      .setTitle('Help — Command Categories')
      .setDescription('Use the dropdown to choose a category. Use the buttons to page or close.')
      .setColor(0x1E90FF)
      .setTimestamp();

    // Select menu for categories
    const selectMenu = new StringSelectMenuBuilder()
      .setCustomId(`help_select_${interaction.id}`) // unique-ish id per interaction to avoid collision
      .setPlaceholder('Choose a category...')
      .addOptions([
        { label: 'General', value: 'general', description: 'General commands' },
        { label: 'Moderation', value: 'moderation', description: 'Moderation commands' },
        { label: 'Utilities', value: 'utilities', description: 'Utility commands' }
      ]);

    // Buttons (previous, next, close)
    const btnPrev = new ButtonBuilder()
      .setCustomId(`help_prev_${interaction.id}`)
      .setLabel('◀ Previous')
      .setStyle(ButtonStyle.Primary);
    const btnNext = new ButtonBuilder()
      .setCustomId(`help_next_${interaction.id}`)
      .setLabel('Next ▶')
      .setStyle(ButtonStyle.Primary);
    const btnClose = new ButtonBuilder()
      .setCustomId(`help_close_${interaction.id}`)
      .setLabel('Close ✖')
      .setStyle(ButtonStyle.Danger);

    // Build the payload with containerBuilder
    const payload = containerBuilder({
      embed: baseEmbed,
      // we put buttons in a single row here; containerBuilder accepts nested arrays for multiple rows
      buttons: [btnPrev, btnNext, btnClose],
      selectMenus: [selectMenu]
    });

    await interaction.reply(payload);

    // Collector to handle interactions only from the command user, expires after 2 minutes
    const collector = interaction.channel.createMessageComponentCollector({
      componentType: ComponentType.Button, // we'll listen for buttons via separate collector, but we'll also accept selects below
      time: 120000
    });

    // Also create a collector for select menus (so we can use specific component type)
    const selectCollector = interaction.channel.createMessageComponentCollector({
      componentType: ComponentType.StringSelect,
      time: 120000
    });

    // Simple page state for example
    let page = 0;
    const pages = [
      new EmbedBuilder(baseEmbed).setDescription('Page 1 — General commands:\n- help\n- ping\n- info'),
      new EmbedBuilder(baseEmbed).setDescription('Page 2 — Moderation commands:\n- ban\n- kick\n- mute'),
      new EmbedBuilder(baseEmbed).setDescription('Page 3 — Utility commands:\n- uptime\n- stats\n- avatar')
    ];

    const updateMsg = async (updateOptions) => {
      try {
        await interaction.editReply(updateOptions);
      } catch (err) {
        // ignore if cannot edit (message deleted, etc.)
        console.error('Failed to edit help message', err);
      }
    };

    collector.on('collect', async (i) => {
      // only allow the command user to interact
      if (i.user.id !== interaction.user.id) {
        await i.reply({ content: "You can't use this.", ephemeral: true }).catch(() => {});
        return;
      }

      if (i.customId === `help_close_${interaction.id}`) {
        // close -> disable components and update embed footer
        const closedEmbed = new EmbedBuilder(pages[page]).setFooter({ text: 'This help session is closed.' });
        const disabledButtons = [btnPrev, btnNext, btnClose].map(b => ButtonBuilder.from(b).setDisabled(true));
        const disabledSelects = [StringSelectMenuBuilder.from(selectMenu).setDisabled(true)];
        await updateMsg(containerBuilder({ embed: closedEmbed, buttons: disabledButtons, selectMenus: disabledSelects }));
        collector.stop();
        selectCollector.stop();
        await i.deferUpdate().catch(() => {});
        return;
      }

      if (i.customId === `help_prev_${interaction.id}`) {
        page = (page <= 0) ? pages.length - 1 : page - 1;
        await updateMsg(containerBuilder({ embed: pages[page], buttons: [btnPrev, btnNext, btnClose], selectMenus: [selectMenu] }));
        await i.deferUpdate().catch(() => {});
        return;
      }

      if (i.customId === `help_next_${interaction.id}`) {
        page = (page + 1) % pages.length;
        await updateMsg(containerBuilder({ embed: pages[page], buttons: [btnPrev, btnNext, btnClose], selectMenus: [selectMenu] }));
        await i.deferUpdate().catch(() => {});
        return;
      }
    });

    selectCollector.on('collect', async (i) => {
      if (i.user.id !== interaction.user.id) {
        await i.reply({ content: "You can't use this.", ephemeral: true }).catch(() => {});
        return;
      }
      // handle select menu selection
      const selected = i.values[0]; // e.g. 'general'
      switch (selected) {
        case 'general':
          page = 0;
          break;
        case 'moderation':
          page = 1;
          break;
        case 'utilities':
          page = 2;
          break;
        default:
          page = 0;
      }

      await updateMsg(containerBuilder({ embed: pages[page], buttons: [btnPrev, btnNext, btnClose], selectMenus: [selectMenu] }));
      await i.deferUpdate().catch(() => {});
    });

    // When collectors end, disable interactive components to avoid stale interactions
    const disableAll = async () => {
      try {
        const disabledButtons = [btnPrev, btnNext, btnClose].map(b => ButtonBuilder.from(b).setDisabled(true));
        const disabledSelects = [StringSelectMenuBuilder.from(selectMenu).setDisabled(true)];
        await updateMsg(containerBuilder({ embed: new EmbedBuilder(pages[page]).setFooter({ text: 'Session expired.' }), buttons: disabledButtons, selectMenus: disabledSelects }));
      } catch (err) {
        console.error('Failed to disable help components on end', err);
      }
    };

    collector.on('end', disableAll);
    selectCollector.on('end', disableAll);
  }
};
